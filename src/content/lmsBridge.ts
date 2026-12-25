import {
  detectCategory,
  detectMerdekaStage,
  detectTopicNumber,
  extractLinksFromHtml,
  htmlToPlainText,
} from '../lib/mapper';
import type { Course, LmsItem, LmsItemKind, RubricCriterion, WorkStatus } from '../types';

declare global {
  interface Window {
    __LMS_STUDY_MAP_BRIDGE_LOADED__?: boolean;
  }
}

interface CanvasCourse {
  id: number;
  name: string;
  course_code?: string;
  term?: { name?: string };
  workflow_state?: string;
}

interface CanvasModuleItem {
  id: number;
  title: string;
  type: string;
  position: number;
  content_id?: number;
  page_url?: string;
  html_url?: string;
  external_url?: string;
  completion_requirement?: {
    completed?: boolean;
    type?: string;
  };
  content_details?: {
    due_at?: string;
    unlock_at?: string;
    points_possible?: number;
    locked_for_user?: boolean;
  };
}

interface CanvasModule {
  id: number;
  name: string;
  position: number;
  state?: string;
  items?: CanvasModuleItem[];
}

interface CanvasSubmission {
  workflow_state?: string;
  attempt?: number | null;
  score?: number | null;
  grade?: string | null;
  excused?: boolean;
  missing?: boolean;
  submitted_at?: string | null;
}

interface CanvasDiscussionEntry {
  user_id?: number | string;
  replies?: CanvasDiscussionEntry[];
}

function hasUserReplied(entries: CanvasDiscussionEntry[] | undefined, selfUserId: string): boolean {
  if (!entries || !entries.length) return false;
  for (const e of entries) {
    if (String(e.user_id) === selfUserId) return true;
    if (e.replies && hasUserReplied(e.replies, selfUserId)) return true;
  }
  return false;
}

async function runBatched<T>(list: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < list.length; i += size) {
    await Promise.all(list.slice(i, i + size).map(fn));
  }
}

interface CanvasRubric {
  id: string;
  description: string;
  long_description?: string;
  points: number;
}

interface CanvasAssignment {
  id: number;
  name: string;
  description?: string;
  due_at?: string;
  unlock_at?: string;
  points_possible?: number;
  submission_types?: string[];
  quiz_id?: number;
  discussion_topic?: { id?: number };
  html_url?: string;
  locked_for_user?: boolean;
  submission?: CanvasSubmission;
  rubric?: CanvasRubric[];
}

interface CanvasDiscussion {
  id: number;
  title: string;
  message?: string;
  html_url?: string;
  posted_at?: string;
  assignment_id?: number;
  todo_date?: string;
  read_state?: string;
  locked_for_user?: boolean;
}

interface CanvasQuiz {
  id: number;
  title: string;
  description?: string;
  due_at?: string;
  points_possible?: number;
  html_url?: string;
  locked_for_user?: boolean;
  assignment_id?: number;
}

interface CanvasPage {
  page_id?: number;
  url: string;
  title: string;
  html_url?: string;
  body?: string;
}

interface CanvasFile {
  id: number;
  display_name: string;
  filename: string;
  size?: number;
  ['content-type']?: string;
  url?: string;
  folder_id?: number;
}

const origin = window.location.origin;

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(',');
  for (const part of parts) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/i);
    if (match) return match[1];
  }
  return null;
}

interface PaginatedResult<T> {
  items: T[];
  truncated: boolean;
}

class SessionExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

async function fetchCanvasPaginatedMeta<T>(path: string, maxPages = 5): Promise<PaginatedResult<T>> {
  let nextUrl: string | null = path.startsWith('http') ? path : `${origin}${path}`;
  const results: T[] = [];
  let count = 0;

  while (nextUrl && count < maxPages) {
    count++;
    const res = await fetch(nextUrl, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (res.status === 401) {
      throw new SessionExpiredError('Sesi login LMS habis (HTTP 401). Silakan login ulang di tab LMS lalu coba sync lagi.');
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} pada ${path}`);
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new SessionExpiredError('Sesi login LMS kemungkinan habis (server mengembalikan halaman HTML, bukan JSON). Silakan login ulang.');
    }
    const data = await res.json();
    if (Array.isArray(data)) {
      results.push(...(data as T[]));
    } else {
      break;
    }
    nextUrl = parseNextLink(res.headers.get('link'));
  }
  return { items: results, truncated: Boolean(nextUrl) };
}

async function fetchCanvasPaginated<T>(path: string, maxPages = 5): Promise<T[]> {
  return (await fetchCanvasPaginatedMeta<T>(path, maxPages)).items;
}

function isStrictTaskCompletion(req?: { completed?: boolean; type?: string }): boolean {
  if (!req?.completed) return false;
  // Never treat "must_view" (simply opening the page to read instructions) as submitting a task!
  const t = (req.type || '').toLowerCase();
  return t === 'must_submit' || t === 'must_contribute' || t === 'min_score' || t === 'must_mark_done';
}

function hasNoCanvasSubmitBox(submissionTypes?: string[]): boolean {
  if (!submissionTypes || submissionTypes.length === 0) return false;
  return submissionTypes.every((t) => t === 'none' || t === 'not_graded' || t === 'on_paper');
}

function mapSubmissionStatus(
  sub?: CanvasSubmission,
  strictModuleCompleted?: boolean,
  allowViewCompletion = false,
  materialCompleted = false,
): WorkStatus {
  if (sub) {
    if (
      sub.workflow_state === 'graded' ||
      sub.workflow_state === 'complete' ||
      sub.grade === 'complete' ||
      sub.excused ||
      (sub.score !== null && sub.score !== undefined)
    ) {
      return 'graded';
    }
    if (
      sub.workflow_state === 'submitted' ||
      sub.workflow_state === 'pending_review' ||
      Boolean(sub.submitted_at) ||
      (typeof sub.attempt === 'number' && sub.attempt >= 1)
    ) {
      return 'submitted';
    }
    // For assignments WITHOUT a submit box (none / not_graded / on_paper), Canvas always keeps workflow_state='unsubmitted',
    // so module completion_requirement.completed is the real completion signal (e.g. Matrikulasi)!
    if (allowViewCompletion && materialCompleted) {
      return 'submitted';
    }
    // If Canvas explicitly reports "unsubmitted" with attempt 0/null and no submitted_at, it is NOT done!
    if (sub.workflow_state === 'unsubmitted') {
      return sub.missing ? 'missing' : 'not_started';
    }
  }
  if (strictModuleCompleted) return 'submitted';
  if (allowViewCompletion && materialCompleted) return 'submitted';
  if (sub?.missing) return 'missing';
  return 'not_started';
}

function mapRubric(rubric?: CanvasRubric[]): RubricCriterion[] | undefined {
  if (!rubric || !rubric.length) return undefined;
  return rubric.map((r) => ({
    id: String(r.id),
    description: r.description,
    longDescription: r.long_description,
    points: r.points,
  }));
}

async function syncViaCanvasApi(): Promise<{
  ok: boolean;
  source: 'canvas_api';
  courses: Course[];
  items: LmsItem[];
  warnings: string[];
  completeEndpoints: Record<string, { modulesOk: boolean; assignmentsOk: boolean; truncated: boolean }>;
}> {
  const warnings: string[] = [];
  const completeEndpoints: Record<string, { modulesOk: boolean; assignmentsOk: boolean; truncated: boolean }> = {};
  const now = new Date().toISOString();

  const coursesRes = await fetchCanvasPaginatedMeta<CanvasCourse>(
    '/api/v1/courses?enrollment_state=active&include[]=term&per_page=50',
    2,
  );
  if (coursesRes.truncated) {
    warnings.push('Daftar kursus melebihi 100 item dan terpotong pada batas pagination.');
  }
  // Filter valid named courses
  let rawCourses = coursesRes.items.filter((c) => c && c.id && c.name);

  if (rawCourses.length === 0) {
    // Check if currently inside a course page `/courses/:id`
    const match = window.location.pathname.match(/\/courses\/(\d+)/);
    if (match) {
      const res = await fetch(`${origin}/api/v1/courses/${match[1]}?include[]=term`, {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const single = (await res.json()) as CanvasCourse;
        if (single?.id && single?.name) rawCourses = [single];
      }
    }
  }

  if (rawCourses.length === 0) {
    throw new Error('Tidak ada kursus aktif yang ditemukan melalui Canvas API.');
  }

  const courses: Course[] = [];
  const allItems: LmsItem[] = [];

  // Fetch logged-in user ID once so we can verify whether the user replied inside discussions without module checkmarks
  let selfUserId: string | null = null;
  try {
    const meRes = await fetch(`${origin}/api/v1/users/self`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (meRes.ok) {
      const me = (await meRes.json()) as { id?: number | string };
      if (me?.id !== undefined) selfUserId = String(me.id);
    }
  } catch {
    // Optional — deep discussion reply check simply skips if unavailable
  }

  for (const rc of rawCourses) {
    const courseId = `canvas:${rc.id}`;
    const courseUrl = `${origin}/courses/${rc.id}`;
    const itemMap = new Map<string, LmsItem>();

    // Helper to attach module metadata when available
    const ensureItem = (key: string, partial: Omit<LmsItem, 'id' | 'courseId' | 'createdAt' | 'updatedAt' | 'userNotes' | 'draftContent' | 'checklistDone' | 'embeddedLinks'> & { embeddedLinks?: LmsItem['embeddedLinks'] }) => {
      const id = `${courseId}:${key}`;
      const existing = itemMap.get(id);
      const next: LmsItem = {
        ...(existing || {
          id,
          courseId,
          userNotes: '',
          draftContent: '',
          checklistDone: {},
          embeddedLinks: [],
          createdAt: now,
          updatedAt: now,
        }),
        ...partial,
        id,
        courseId,
        embeddedLinks: partial.embeddedLinks ?? existing?.embeddedLinks ?? [],
        updatedAt: now,
      };
      itemMap.set(id, next);
      return next;
    };

    // 1. Modules (gives sequence, MERDEKA stage, Topik grouping!)
    let modules: CanvasModule[] = [];
    let modulesOk = false;
    let assignmentsOk = false;
    let courseTruncated = false;
    try {
      const modRes = await fetchCanvasPaginatedMeta<CanvasModule>(
        `/api/v1/courses/${rc.id}/modules?include[]=items&include[]=content_details&per_page=100`,
        4,
      );
      modules = modRes.items;
      modulesOk = true;
      if (modRes.truncated) {
        courseTruncated = true;
        warnings.push(`Modul kursus "${rc.name}" melebihi batas pagination dan terpotong.`);
      }
    } catch (e) {
      if (e instanceof SessionExpiredError) throw e;
      warnings.push(`Modul kursus "${rc.name}" tidak dapat dibaca (${e instanceof Error ? e.message : 'restricted'}).`);
    }

    const moduleLookupByKindId = new Map<string, {
      moduleId: string;
      moduleName: string;
      modulePosition: number;
      itemPosition: number;
      merdekaStage: LmsItem['merdekaStage'];
      topicNumber?: number;
      completed?: boolean;
      materialCompleted?: boolean;
      locked?: boolean;
    }>();

    for (const mod of modules) {
      let currentSubHeader = '';
      for (const mi of mod.items || []) {
        if (mi.type === 'SubHeader') {
          currentSubHeader = mi.title;
          continue;
        }
        const stage = detectMerdekaStage(`${currentSubHeader} ${mi.title} ${mod.name}`);
        const topicNumber = detectTopicNumber(mod.name, currentSubHeader, mi.title);
        // Materials (file/page) count as done on view; tasks require strict submission/contribution/attempt>=1!
        const materialCompleted = Boolean(mi.completion_requirement?.completed);
        const taskCompleted = isStrictTaskCompletion(mi.completion_requirement);
        const meta = {
          moduleId: String(mod.id),
          moduleName: mod.name,
          modulePosition: mod.position,
          itemPosition: mi.position,
          merdekaStage: stage,
          topicNumber,
          completed: taskCompleted,
          materialCompleted,
          locked: mi.content_details?.locked_for_user,
        };

        if (mi.type === 'Assignment' && mi.content_id) {
          moduleLookupByKindId.set(`assignment:${mi.content_id}`, meta);
          // Seed from module in case course Assignments tab/endpoint is hidden (403)
          ensureItem(`assignment:${mi.content_id}`, {
            canvasId: String(mi.content_id),
            ...meta,
            kind: 'assignment',
            category: detectCategory(mi.title, 'assignment'),
            isTask: true,
            title: mi.title,
            url: `${courseUrl}/assignments/${mi.content_id}`,
            dueAt: mi.content_details?.due_at,
            unlockAt: mi.content_details?.unlock_at,
            pointsPossible: mi.content_details?.points_possible,
            status: taskCompleted ? 'submitted' : 'not_started',
            completed: taskCompleted,
          });
        } else if (mi.type === 'Discussion' && mi.content_id) {
          moduleLookupByKindId.set(`discussion:${mi.content_id}`, meta);
          ensureItem(`discussion:${mi.content_id}`, {
            canvasId: String(mi.content_id),
            ...meta,
            kind: 'discussion',
            category: detectCategory(mi.title, 'discussion'),
            isTask: true,
            title: mi.title,
            url: `${courseUrl}/discussion_topics/${mi.content_id}`,
            dueAt: mi.content_details?.due_at,
            status: taskCompleted ? 'submitted' : 'not_started',
            completed: taskCompleted,
          });
        } else if (mi.type === 'Quiz' && mi.content_id) {
          moduleLookupByKindId.set(`quiz:${mi.content_id}`, meta);
          ensureItem(`quiz:${mi.content_id}`, {
            canvasId: String(mi.content_id),
            ...meta,
            kind: 'quiz',
            category: 'kuis',
            isTask: true,
            title: mi.title,
            url: `${courseUrl}/quizzes/${mi.content_id}`,
            dueAt: mi.content_details?.due_at,
            pointsPossible: mi.content_details?.points_possible,
            status: taskCompleted ? 'submitted' : 'not_started',
            completed: taskCompleted,
          });
        } else if (mi.type === 'File' && mi.content_id) {
          moduleLookupByKindId.set(`file:${mi.content_id}`, { ...meta, completed: materialCompleted });
          ensureItem(`file:${mi.content_id}`, {
            canvasId: String(mi.content_id),
            ...meta,
            kind: 'file',
            category: detectCategory(mi.title, 'file', mi.title),
            isTask: false,
            title: mi.title,
            fileName: mi.title,
            // Always use direct Canvas file download URL (never mi.html_url which points to /modules/items/:id!)
            url: `${courseUrl}/files/${mi.content_id}/download?download_frd=1`,
            status: materialCompleted ? 'submitted' : 'not_started',
            completed: materialCompleted,
          });
        } else if (mi.type === 'Page' && mi.page_url) {
          moduleLookupByKindId.set(`page:${mi.page_url}`, { ...meta, completed: materialCompleted });
          ensureItem(`page:${mi.page_url}`, {
            canvasId: mi.page_url,
            ...meta,
            kind: 'page',
            category: detectCategory(mi.title, 'page'),
            isTask: false,
            title: mi.title,
            url: mi.html_url || `${courseUrl}/pages/${encodeURIComponent(mi.page_url)}`,
            status: materialCompleted ? 'submitted' : 'not_started',
            completed: materialCompleted,
          });
        } else if (mi.type === 'ExternalUrl' || mi.type === 'ExternalTool') {
          const isTool = mi.type === 'ExternalTool';
          const extDone = isTool ? taskCompleted : materialCompleted;
          ensureItem(`external_url:${mi.id}`, {
            canvasId: String(mi.id),
            ...meta,
            kind: 'external_url',
            category: detectCategory(mi.title, 'external_url'),
            isTask: isTool,
            title: mi.title,
            url: mi.external_url || mi.html_url || courseUrl,
            dueAt: mi.content_details?.due_at,
            pointsPossible: mi.content_details?.points_possible,
            status: extDone ? 'submitted' : 'not_started',
            completed: extDone,
          });
        }
      }
    }

    // 2. Assignments
    try {
      const assignRes = await fetchCanvasPaginatedMeta<CanvasAssignment>(
        `/api/v1/courses/${rc.id}/assignments?include[]=submission&per_page=100`,
        4,
      );
      const assignments = assignRes.items;
      assignmentsOk = true;
      if (assignRes.truncated) {
        courseTruncated = true;
        warnings.push(`Daftar tugas kursus "${rc.name}" melebihi batas pagination dan terpotong.`);
      }
      for (const a of assignments) {
        // Canvas returns quizzes/graded discussions inside /assignments with quiz_id or discussion_topic.id!
        // Look up module metadata from BOTH assignment:id and quiz:quiz_id / discussion:discussion_id,
        // and immediately delete any duplicate module seed even when /quizzes or /discussion_topics returns 403!
        const metaAssign = moduleLookupByKindId.get(`assignment:${a.id}`);
        const metaQuiz = a.quiz_id ? moduleLookupByKindId.get(`quiz:${a.quiz_id}`) : undefined;
        const metaDisc = a.discussion_topic?.id
          ? moduleLookupByKindId.get(`discussion:${a.discussion_topic.id}`)
          : undefined;
        const meta = metaAssign || metaQuiz || metaDisc;

        if (a.quiz_id) itemMap.delete(`${courseId}:quiz:${a.quiz_id}`);
        if (a.discussion_topic?.id) itemMap.delete(`${courseId}:discussion:${a.discussion_topic.id}`);

        const noSubmitBox = hasNoCanvasSubmitBox(a.submission_types);
        const status = mapSubmissionStatus(
          a.submission,
          meta?.completed,
          noSubmitBox,
          Boolean(meta?.materialCompleted),
        );
        const plainText = htmlToPlainText(a.description);
        const embeddedLinks = extractLinksFromHtml(a.description, origin, a.name);
        const detectedCat = a.quiz_id || a.submission_types?.includes('online_quiz')
          ? 'kuis'
          : a.discussion_topic?.id || a.submission_types?.includes('discussion_topic')
            ? detectCategory(a.name, 'discussion')
            : detectCategory(a.name, 'assignment');
        ensureItem(`assignment:${a.id}`, {
          canvasId: String(a.id),
          moduleId: meta?.moduleId,
          moduleName: meta?.moduleName,
          modulePosition: meta?.modulePosition,
          itemPosition: meta?.itemPosition,
          merdekaStage: meta?.merdekaStage || detectMerdekaStage(a.name),
          topicNumber: meta?.topicNumber ?? detectTopicNumber(a.name, meta?.moduleName),
          kind: 'assignment',
          category: detectedCat,
          isTask: true,
          title: a.name,
          url: a.html_url || `${courseUrl}/assignments/${a.id}`,
          htmlBody: a.description,
          plainText,
          extractedSource: plainText ? 'html' : undefined,
          dueAt: a.due_at,
          unlockAt: a.unlock_at,
          pointsPossible: a.points_possible,
          submissionTypes: a.submission_types,
          score: a.submission?.score ?? null,
          status,
          completed: status === 'submitted' || status === 'graded',
          locked: a.locked_for_user ?? meta?.locked,
          rubric: mapRubric(a.rubric),
          embeddedLinks,
        });
      }
    } catch {
      // Fallback: fetch individual assignments discovered inside modules
      const modAssigns = Array.from(itemMap.values()).filter((it) => it.kind === 'assignment' && it.canvasId && !it.htmlBody);
      for (const ma of modAssigns.slice(0, 40)) {
        try {
          const aRes = await fetch(`${origin}/api/v1/courses/${rc.id}/assignments/${ma.canvasId}?include[]=submission`, {
            credentials: 'include',
            headers: { Accept: 'application/json' },
          });
          if (aRes.ok) {
            const a = (await aRes.json()) as CanvasAssignment;
            const lookup = moduleLookupByKindId.get(`assignment:${a.id}`);
            const status = mapSubmissionStatus(
              a.submission,
              ma.completed,
              hasNoCanvasSubmitBox(a.submission_types),
              Boolean(lookup?.materialCompleted),
            );
            const plainText = htmlToPlainText(a.description);
            ensureItem(`assignment:${a.id}`, {
              canvasId: String(a.id),
              moduleId: ma.moduleId,
              moduleName: ma.moduleName,
              modulePosition: ma.modulePosition,
              itemPosition: ma.itemPosition,
              merdekaStage: ma.merdekaStage || detectMerdekaStage(a.name),
              topicNumber: ma.topicNumber ?? detectTopicNumber(a.name, ma.moduleName),
              kind: 'assignment',
              category: detectCategory(a.name, 'assignment'),
              isTask: true,
              title: a.name,
              url: a.html_url || ma.url,
              htmlBody: a.description,
              plainText,
              extractedSource: plainText ? 'html' : undefined,
              dueAt: a.due_at,
              unlockAt: a.unlock_at,
              pointsPossible: a.points_possible,
              submissionTypes: a.submission_types,
              score: a.submission?.score ?? null,
              status,
              completed: status === 'submitted' || status === 'graded',
              locked: a.locked_for_user ?? ma.locked,
              rubric: mapRubric(a.rubric),
              embeddedLinks: extractLinksFromHtml(a.description, origin, a.name),
            });
          }
        } catch {
          // keep seeded module assignment
        }
      }
    }

    // 3. Discussions (deduplicate against graded assignments via d.assignment_id!)
    try {
      const discussions = await fetchCanvasPaginated<CanvasDiscussion>(
        `/api/v1/courses/${rc.id}/discussion_topics?per_page=100`,
        3,
      );
      for (const d of discussions) {
        const meta = moduleLookupByKindId.get(`discussion:${d.id}`);
        const plainText = htmlToPlainText(d.message);
        const embeddedLinks = extractLinksFromHtml(d.message, origin, d.title);

        if (d.assignment_id && itemMap.has(`${courseId}:assignment:${d.assignment_id}`)) {
          // Graded discussion already tracked as assignment — enrich it & drop duplicate module seed
          const assignItem = itemMap.get(`${courseId}:assignment:${d.assignment_id}`)!;
          itemMap.delete(`${courseId}:discussion:${d.id}`);
          ensureItem(`assignment:${d.assignment_id}`, {
            ...assignItem,
            category: assignItem.category === 'tugas' ? 'diskusi' : assignItem.category,
            moduleId: assignItem.moduleId || meta?.moduleId,
            moduleName: assignItem.moduleName || meta?.moduleName,
            modulePosition: assignItem.modulePosition ?? meta?.modulePosition,
            itemPosition: assignItem.itemPosition ?? meta?.itemPosition,
            merdekaStage:
              assignItem.merdekaStage && assignItem.merdekaStage !== 'Pengantar / Umum'
                ? assignItem.merdekaStage
                : meta?.merdekaStage || detectMerdekaStage(d.title),
            topicNumber: assignItem.topicNumber ?? meta?.topicNumber ?? detectTopicNumber(d.title, meta?.moduleName),
            status:
              assignItem.status === 'not_started' && meta?.completed ? 'submitted' : assignItem.status,
            completed: assignItem.completed || meta?.completed,
            plainText: assignItem.plainText || plainText,
            embeddedLinks:
              assignItem.embeddedLinks.length >= embeddedLinks.length ? assignItem.embeddedLinks : embeddedLinks,
          });
          continue;
        }

        const isDone = Boolean(meta?.completed);
        ensureItem(`discussion:${d.id}`, {
          canvasId: String(d.id),
          moduleId: meta?.moduleId,
          moduleName: meta?.moduleName,
          modulePosition: meta?.modulePosition,
          itemPosition: meta?.itemPosition,
          merdekaStage: meta?.merdekaStage || detectMerdekaStage(d.title),
          topicNumber: meta?.topicNumber ?? detectTopicNumber(d.title, meta?.moduleName),
          kind: 'discussion',
          category: detectCategory(d.title, 'discussion'),
          isTask: true,
          title: d.title,
          url: d.html_url || `${courseUrl}/discussion_topics/${d.id}`,
          htmlBody: d.message,
          plainText,
          extractedSource: plainText ? 'html' : undefined,
          dueAt: d.todo_date,
          status: isDone ? 'submitted' : 'not_started',
          completed: isDone,
          locked: d.locked_for_user ?? meta?.locked,
          embeddedLinks,
        });
      }
    } catch {
      // Optional endpoint — ignore silently if disabled
    }

    // 4. Quizzes (deduplicate against graded assignments via q.assignment_id & check quiz submission!)
    try {
      const quizzes = await fetchCanvasPaginated<CanvasQuiz>(
        `/api/v1/courses/${rc.id}/quizzes?per_page=100`,
        2,
      );
      for (const q of quizzes) {
        const meta = moduleLookupByKindId.get(`quiz:${q.id}`);
        const plainText = htmlToPlainText(q.description);

        if (q.assignment_id && itemMap.has(`${courseId}:assignment:${q.assignment_id}`)) {
          // Quiz already tracked via its linked assignment with accurate graded/submitted status!
          const assignItem = itemMap.get(`${courseId}:assignment:${q.assignment_id}`)!;
          itemMap.delete(`${courseId}:quiz:${q.id}`);
          ensureItem(`assignment:${q.assignment_id}`, {
            ...assignItem,
            category: 'kuis',
            moduleId: assignItem.moduleId || meta?.moduleId,
            moduleName: assignItem.moduleName || meta?.moduleName,
            modulePosition: assignItem.modulePosition ?? meta?.modulePosition,
            itemPosition: assignItem.itemPosition ?? meta?.itemPosition,
            merdekaStage:
              assignItem.merdekaStage && assignItem.merdekaStage !== 'Pengantar / Umum'
                ? assignItem.merdekaStage
                : meta?.merdekaStage || detectMerdekaStage(q.title),
            topicNumber: assignItem.topicNumber ?? meta?.topicNumber ?? detectTopicNumber(q.title, meta?.moduleName),
            status:
              assignItem.status === 'not_started' && meta?.completed ? 'submitted' : assignItem.status,
            completed: assignItem.completed || meta?.completed,
            plainText: assignItem.plainText || plainText,
          });
          continue;
        }

        // Check actual submission status for non-assignment / practice quizzes
        let quizStatus: WorkStatus = meta?.completed ? 'submitted' : 'not_started';
        let quizDone = Boolean(meta?.completed);
        let quizScore: number | null = null;
        if (!quizDone) {
          try {
            const subRes = await fetch(
              `${origin}/api/v1/courses/${rc.id}/quizzes/${q.id}/submissions`,
              { credentials: 'include', headers: { Accept: 'application/json' } },
            );
            if (subRes.ok) {
              const subJson = (await subRes.json()) as {
                quiz_submissions?: Array<{
                  workflow_state?: string;
                  score?: number | null;
                  finished_at?: string | null;
                }>;
              };
              const subs = subJson?.quiz_submissions || [];
              const completedSub = subs.find(
                (s: { workflow_state?: string; score?: number | null; finished_at?: string | null; attempt?: number | null }) =>
                  s.workflow_state === 'complete' ||
                  s.workflow_state === 'pending_review' ||
                  Boolean(s.finished_at) ||
                  (typeof s.attempt === 'number' && s.attempt >= 1),
              );
              if (completedSub) {
                quizDone = true;
                quizStatus = completedSub.workflow_state === 'complete' ? 'graded' : 'submitted';
                quizScore = completedSub.score ?? null;
              }
            }
          } catch {
            // Keep module completion fallback
          }
        }

        ensureItem(`quiz:${q.id}`, {
          canvasId: String(q.id),
          moduleId: meta?.moduleId,
          moduleName: meta?.moduleName,
          modulePosition: meta?.modulePosition,
          itemPosition: meta?.itemPosition,
          merdekaStage: meta?.merdekaStage || detectMerdekaStage(q.title),
          topicNumber: meta?.topicNumber ?? detectTopicNumber(q.title, meta?.moduleName),
          kind: 'quiz',
          category: 'kuis',
          isTask: true,
          title: q.title,
          url: q.html_url || `${courseUrl}/quizzes/${q.id}`,
          htmlBody: q.description,
          plainText,
          extractedSource: plainText ? 'html' : undefined,
          dueAt: q.due_at,
          pointsPossible: q.points_possible,
          score: quizScore,
          status: quizStatus,
          completed: quizDone,
          locked: q.locked_for_user ?? meta?.locked,
          embeddedLinks: extractLinksFromHtml(q.description, origin, q.title),
        });
      }
    } catch {
      // Quizzes API may be disabled on some courses
    }

    // 4A. Safety-net deduplication: if a module Quiz or Discussion seed has the exact same normalized title
    // as an Assignment (common when /quizzes or /discussion_topics returns 403), merge metadata into the Assignment and remove the duplicate!
    const normTitle = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
    const assignmentByNormTitle = new Map<string, LmsItem>();
    for (const it of itemMap.values()) {
      if (it.kind === 'assignment') {
        assignmentByNormTitle.set(normTitle(it.title), it);
      }
    }
    for (const [key, it] of Array.from(itemMap.entries())) {
      if (it.kind !== 'quiz' && it.kind !== 'discussion') continue;
      const twin = assignmentByNormTitle.get(normTitle(it.title));
      if (!twin) continue;
      // Only merge if the assignment actually matches quiz/discussion or has same module/title
      const typesMatch =
        (it.kind === 'quiz' && twin.submissionTypes?.includes('online_quiz')) ||
        (it.kind === 'discussion' && twin.submissionTypes?.includes('discussion_topic')) ||
        twin.moduleId === it.moduleId ||
        !twin.moduleId;
      if (!typesMatch) continue;
      itemMap.set(twin.id, {
        ...twin,
        moduleId: twin.moduleId || it.moduleId,
        moduleName: twin.moduleName || it.moduleName,
        modulePosition: twin.modulePosition ?? it.modulePosition,
        itemPosition: twin.itemPosition ?? it.itemPosition,
        merdekaStage:
          twin.merdekaStage && twin.merdekaStage !== 'Pengantar / Umum'
            ? twin.merdekaStage
            : it.merdekaStage,
        topicNumber: twin.topicNumber ?? it.topicNumber,
        category: it.kind === 'quiz' ? 'kuis' : twin.category,
        plainText: twin.plainText || it.plainText,
        embeddedLinks: twin.embeddedLinks.length >= it.embeddedLinks.length ? twin.embeddedLinks : it.embeddedLinks,
      });
      itemMap.delete(key);
    }

    // 4B. Deep completion check for courses without module checkmarks (e.g. Filosofi Pendidikan):
    // checks inside /submissions/self (attempt >= 1) and /discussion_topics/:id/view (user reply exists)
    let deepFixedCount = 0;

    const allUnconfirmedAssignments = Array.from(itemMap.values()).filter(
      (it) => it.kind === 'assignment' && it.canvasId && (it.status === 'not_started' || it.status === 'missing'),
    );
    if (allUnconfirmedAssignments.length > 45) {
      warnings.push(
        `Verifikasi dalam "${rc.name}": ${allUnconfirmedAssignments.length - 45} tugas tambahan melewati batas 45 item per sync.`,
      );
    }
    const unconfirmedAssignments = allUnconfirmedAssignments.slice(0, 45);
    await runBatched(unconfirmedAssignments, 4, async (item) => {
      try {
        const subRes = await fetch(
          `${origin}/api/v1/courses/${rc.id}/assignments/${item.canvasId}/submissions/self`,
          { credentials: 'include', headers: { Accept: 'application/json' } },
        );
        if (!subRes.ok) return;
        const sub = (await subRes.json()) as CanvasSubmission;
        const lookup = moduleLookupByKindId.get(`assignment:${item.canvasId}`);
        const detectedStatus = mapSubmissionStatus(
          sub,
          false,
          hasNoCanvasSubmitBox(item.submissionTypes),
          Boolean(lookup?.materialCompleted),
        );
        if (detectedStatus === 'submitted' || detectedStatus === 'graded') {
          deepFixedCount++;
          ensureItem(`assignment:${item.canvasId}`, {
            ...item,
            status: detectedStatus,
            completed: true,
            score: sub.score ?? item.score ?? null,
          });
        }
      } catch {
        // Ignore individual restricted endpoint
      }
    });

    if (selfUserId) {
      const allUnconfirmedDiscussions = Array.from(itemMap.values()).filter(
        (it) => it.kind === 'discussion' && it.canvasId && it.status === 'not_started',
      );
      if (allUnconfirmedDiscussions.length > 35) {
        warnings.push(
          `Verifikasi dalam "${rc.name}": ${allUnconfirmedDiscussions.length - 35} diskusi tambahan melewati batas 35 item per sync.`,
        );
      }
      const unconfirmedDiscussions = allUnconfirmedDiscussions.slice(0, 35);
      await runBatched(unconfirmedDiscussions, 4, async (item) => {
        try {
          const vRes = await fetch(
            `${origin}/api/v1/courses/${rc.id}/discussion_topics/${item.canvasId}/view`,
            { credentials: 'include', headers: { Accept: 'application/json' } },
          );
          if (!vRes.ok) return;
          const vJson = (await vRes.json()) as { view?: CanvasDiscussionEntry[] };
          if (hasUserReplied(vJson?.view, selfUserId!)) {
            deepFixedCount++;
            ensureItem(`discussion:${item.canvasId}`, {
              ...item,
              status: 'submitted',
              completed: true,
            });
          }
        } catch {
          // Ignore individual locked discussion
        }
      });
    }

    if (deepFixedCount > 0) {
      warnings.push(
        `Verifikasi dalam "${rc.name}": ${deepFixedCount} tugas/diskusi terdeteksi sudah selesai (upaya ≥ 1 atau balasan Anda ditemukan).`,
      );
    }

    // 5. Files (optional — sometimes restricted for students in Canvas)
    try {
      const files = await fetchCanvasPaginated<CanvasFile>(
        `/api/v1/courses/${rc.id}/files?per_page=100`,
        3,
      );
      for (const f of files) {
        const meta = moduleLookupByKindId.get(`file:${f.id}`);
        ensureItem(`file:${f.id}`, {
          canvasId: String(f.id),
          moduleId: meta?.moduleId,
          moduleName: meta?.moduleName,
          modulePosition: meta?.modulePosition,
          itemPosition: meta?.itemPosition,
          merdekaStage: meta?.merdekaStage || detectMerdekaStage(f.display_name || f.filename),
          topicNumber: meta?.topicNumber ?? detectTopicNumber(f.display_name, f.filename, meta?.moduleName),
          kind: 'file',
          category: detectCategory(f.display_name || f.filename, 'file', f.filename),
          isTask: false,
          title: f.display_name || f.filename,
          fileName: f.filename,
          fileSize: f.size,
          mimeType: f['content-type'],
          url: f.url || `${courseUrl}/files/${f.id}/download?download_frd=1`,
          status: meta?.completed ? 'submitted' : 'not_started',
          completed: meta?.completed,
        });
      }
    } catch {
      // Fallback: fetch metadata individually for File items found inside Modules (works even when Files tab is hidden!)
      const moduleFileItems = Array.from(itemMap.values()).filter((it) => it.kind === 'file' && it.canvasId);
      const fileLimit = Math.min(moduleFileItems.length, 40);
      for (let idx = 0; idx < fileLimit; idx++) {
        const mf = moduleFileItems[idx];
        try {
          const fRes = await fetch(`${origin}/api/v1/courses/${rc.id}/files/${mf.canvasId}`, {
            credentials: 'include',
            headers: { Accept: 'application/json' },
          });
          if (fRes.ok) {
            const f = (await fRes.json()) as CanvasFile;
            ensureItem(`file:${f.id}`, {
              canvasId: String(f.id),
              moduleId: mf.moduleId,
              moduleName: mf.moduleName,
              modulePosition: mf.modulePosition,
              itemPosition: mf.itemPosition,
              merdekaStage: mf.merdekaStage,
              topicNumber: mf.topicNumber,
              kind: 'file',
              category: detectCategory(f.display_name || f.filename, 'file', f.filename),
              isTask: false,
              title: f.display_name || f.filename || mf.title,
              fileName: f.filename || mf.fileName,
              fileSize: f.size,
              mimeType: f['content-type'],
              url: f.url || `${courseUrl}/files/${f.id}/download?download_frd=1`,
              status: mf.status,
              completed: mf.completed,
            });
          }
        } catch {
          // Keep direct download URL from module item
        }
      }
    }

    // 6. Pages: first try list endpoint, then ALWAYS fetch bodies for module pages missing htmlBody
    // (Canvas PPG courses often hide the Pages tab, so /pages returns 403 while /pages/:slug still works!)
    try {
      const pages = await fetchCanvasPaginated<CanvasPage>(
        `/api/v1/courses/${rc.id}/pages?per_page=100`,
        2,
      );
      for (const p of pages.slice(0, 60)) {
        const meta = moduleLookupByKindId.get(`page:${p.url}`);
        ensureItem(`page:${p.url}`, {
          canvasId: p.url,
          moduleId: meta?.moduleId,
          moduleName: meta?.moduleName,
          modulePosition: meta?.modulePosition,
          itemPosition: meta?.itemPosition,
          merdekaStage: meta?.merdekaStage || detectMerdekaStage(p.title),
          topicNumber: meta?.topicNumber ?? detectTopicNumber(p.title, meta?.moduleName),
          kind: 'page',
          category: detectCategory(p.title, 'page'),
          isTask: false,
          title: p.title,
          url: p.html_url || `${courseUrl}/pages/${encodeURIComponent(p.url)}`,
          htmlBody: p.body,
          plainText: htmlToPlainText(p.body),
          extractedSource: p.body ? 'html' : undefined,
          status: meta?.completed ? 'submitted' : 'not_started',
          completed: meta?.completed,
          embeddedLinks: extractLinksFromHtml(p.body, origin, p.title),
        });
      }
    } catch {
      // Pages tab hidden — fall through to fetch module pages directly by slug!
    }

    const pagesMissingBody = Array.from(itemMap.values()).filter(
      (it) => it.kind === 'page' && it.canvasId && !it.htmlBody,
    );
    if (pagesMissingBody.length > 60) {
      warnings.push(
        `Kursus "${rc.name}" memiliki ${pagesMissingBody.length} halaman modul; hanya 60 halaman pertama yang diambil isinya per sync.`,
      );
    }
    const pageFetchLimit = Math.min(pagesMissingBody.length, 60);
    for (let idx = 0; idx < pageFetchLimit; idx++) {
      const pItem = pagesMissingBody[idx];
      try {
        const detailRes = await fetch(
          `${origin}/api/v1/courses/${rc.id}/pages/${encodeURIComponent(pItem.canvasId!)}`,
          { credentials: 'include', headers: { Accept: 'application/json' } },
        );
        if (detailRes.ok) {
          const detail = (await detailRes.json()) as CanvasPage;
          const plainText = htmlToPlainText(detail.body);
          const embeddedLinks = extractLinksFromHtml(detail.body, origin, detail.title || pItem.title);
          ensureItem(`page:${pItem.canvasId}`, {
            canvasId: pItem.canvasId,
            moduleId: pItem.moduleId,
            moduleName: pItem.moduleName,
            modulePosition: pItem.modulePosition,
            itemPosition: pItem.itemPosition,
            merdekaStage: pItem.merdekaStage,
            topicNumber: pItem.topicNumber,
            kind: 'page',
            category: detectCategory(detail.title || pItem.title, 'page'),
            isTask: false,
            title: detail.title || pItem.title,
            url: detail.html_url || pItem.url,
            htmlBody: detail.body,
            plainText,
            extractedSource: plainText ? 'html' : undefined,
            status: pItem.status,
            completed: pItem.completed,
            embeddedLinks,
          });
        }
      } catch {
        // Ignore individual locked page
      }
    }

    completeEndpoints[courseId] = {
      modulesOk,
      assignmentsOk,
      truncated: courseTruncated,
    };

    courses.push({
      id: courseId,
      canvasId: String(rc.id),
      name: rc.name,
      code: rc.course_code,
      term: rc.term?.name,
      url: courseUrl,
      source: 'canvas_api',
      lastSyncedAt: now,
      modulesCount: modules.length,
    });
    allItems.push(...itemMap.values());
  }

  return { ok: true, source: 'canvas_api', courses, items: allItems, warnings, completeEndpoints };
}

/**
 * Fallback DOM scraper when `/api/v1/*` is restricted or on a non-standard Canvas layout.
 */
function syncViaDomFallback(): {
  ok: boolean;
  source: 'dom_fallback';
  courses: Course[];
  items: LmsItem[];
  warnings: string[];
} {
  const now = new Date().toISOString();
  const warnings: string[] = [
    'Sinkronisasi memakai DOM Fallback (halaman aktif saja). Buka halaman Modules/Courses untuk hasil lebih lengkap.',
  ];
  const courseMatch = window.location.pathname.match(/\/courses\/(\d+)/);
  const courseId = courseMatch ? `canvas:${courseMatch[1]}` : `dom:${window.location.hostname}`;
  const heading =
    document.querySelector('h1.course-title, #breadcrumbs a[href*="/courses/"] .ellipsible, h1')?.textContent?.trim() ||
    document.title ||
    'Kursus LMS Aktif';

  const course: Course = {
    id: courseId,
    canvasId: courseMatch?.[1],
    name: heading,
    url: window.location.href,
    source: 'dom_fallback',
    lastSyncedAt: now,
  };

  const items: LmsItem[] = [];
  const seen = new Set<string>();
  const anchors = Array.from(document.querySelectorAll('a[href]')) as HTMLAnchorElement[];

  let pos = 0;
  for (const a of anchors) {
    const href = a.href;
    const text = (a.textContent || '').replace(/\s+/g, ' ').trim();
    if (!href || !text || text.length < 3 || seen.has(href)) continue;

    let kind: LmsItemKind | null = null;
    if (/\/assignments\/\d+/i.test(href)) kind = 'assignment';
    else if (/\/discussion_topics\/\d+/i.test(href)) kind = 'discussion';
    else if (/\/quizzes\/\d+/i.test(href)) kind = 'quiz';
    else if (/\/files\/\d+/i.test(href)) kind = 'file';
    else if (/\/pages\/[^/?#]+/i.test(href)) kind = 'page';

    if (!kind) continue;
    seen.add(href);
    pos++;
    const moduleEl = a.closest('.context_module');
    const moduleName = moduleEl?.querySelector('.name, h2')?.textContent?.trim() || undefined;
    const isTask = kind === 'assignment' || kind === 'discussion' || kind === 'quiz';
    items.push({
      id: `${courseId}:${kind}:dom-${pos}`,
      courseId,
      moduleName,
      itemPosition: pos,
      merdekaStage: detectMerdekaStage(`${moduleName || ''} ${text}`),
      topicNumber: detectTopicNumber(moduleName, text),
      kind,
      category: detectCategory(text, kind),
      isTask,
      title: text,
      url: href,
      status: 'not_started',
      embeddedLinks: [],
      userNotes: '',
      draftContent: '',
      checklistDone: {},
      createdAt: now,
      updatedAt: now,
    });
  }

  return { ok: true, source: 'dom_fallback', courses: [course], items, warnings };
}

function showToast(message: string, isError = false): void {
  const existing = document.getElementById('lms-sm-toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.id = 'lms-sm-toast';
  toast.className = `lms-sm-toast${isError ? ' lms-sm-toast-err' : ''}`;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4500);
}

function formatInlineMd(escapedLine: string): string {
  return escapedLine
    // Safe inline links [label](https://...)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
      return `<a href="${url}" target="_blank" rel="noreferrer">${label}</a>`;
    })
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
}

function markdownToSimpleHtml(md: string): string {
  const escaped = md
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const lines = escaped.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  const isTableSep = (line: string) => /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      out.push(`<h${level}>${formatInlineMd(hMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const splitRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => formatInlineMd(c.trim()));
      const headers = splitRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        bodyRows.push(splitRow(lines[i]));
        i++;
      }
      out.push(
        `<table border="1" style="border-collapse:collapse;width:100%"><thead><tr>${headers.map((h) => `<th style="padding:6px;text-align:left">${h}</th>`).join('')}</tr></thead><tbody>${bodyRows.map((row) => `<tr>${row.map((c) => `<td style="padding:6px">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`,
      );
      continue;
    }

    // Blockquote
    if (line.startsWith('&gt; ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('&gt; ')) {
        quoteLines.push(formatInlineMd(lines[i].slice(5)));
        i++;
      }
      out.push(`<blockquote>${quoteLines.join('<br/>')}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMd(lines[i].replace(/^\s*[-*]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMd(lines[i].replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !lines[i].startsWith('&gt; ')
    ) {
      para.push(formatInlineMd(lines[i]));
      i++;
    }
    out.push(`<p>${para.join('<br/>')}</p>`);
  }

  return out.join('');
}

/**
 * Inserts draft text into Canvas TinyMCE / contenteditable / textarea WITHOUT ever clicking Submit.
 * When `preRenderedHtml` is passed from serviceWorker (after TinyMCE MAIN-world sync), handles fallback cleanly.
 */
function injectDraftIntoEditor(content: string, skipIframeIfMainHandled = false): { ok: boolean; message: string; html?: string } {
  const html = markdownToSimpleHtml(content);

  if (skipIframeIfMainHandled) {
    showToast('Draf disisipkan ke editor Canvas (state internal TinyMCE tersinkron). Periksa sebelum klik Submit!');
    return {
      ok: true,
      message: 'Draf berhasil disisipkan ke Rich Content Editor Canvas & disinkronkan ke form. Periksa dulu sebelum klik Submit.',
      html,
    };
  }

  // 1. Canvas Rich Content Editor (TinyMCE iframe fallback when MAIN-world global is unavailable)
  const iframe = document.querySelector<HTMLIFrameElement>(
    'iframe.tox-edit-area__iframe, iframe[id$="_ifr"]',
  );
  if (iframe?.contentDocument?.body) {
    const doc = iframe.contentDocument;
    const body = doc.body;
    body.focus();
    // Try execCommand first so undo/internal observers notice the edit
    let inserted = false;
    try {
      const sel = doc.getSelection();
      if (sel) {
        const range = doc.createRange();
        range.selectNodeContents(body);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      inserted = doc.execCommand('insertHTML', false, html);
    } catch {
      inserted = false;
    }
    if (!inserted) {
      body.innerHTML = html;
    }
    body.dispatchEvent(new Event('input', { bubbles: true }));
    body.dispatchEvent(new Event('change', { bubbles: true }));
    body.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    showToast('Draf disisipkan ke editor LMS. Silakan periksa & ketik 1 spasi bila perlu sebelum Submit!');
    return {
      ok: true,
      message: 'Draf berhasil disisipkan ke editor Canvas (mode fallback). Periksa dulu sebelum klik Submit.',
      html,
    };
  }

  // 2. Contenteditable div
  const editable = document.querySelector<HTMLElement>(
    '[contenteditable="true"]:not([aria-hidden="true"])',
  );
  if (editable) {
    editable.focus();
    editable.innerHTML = html;
    editable.dispatchEvent(new Event('input', { bubbles: true }));
    editable.dispatchEvent(new Event('change', { bubbles: true }));
    showToast('Draf disisipkan ke kotak teks. Silakan periksa sebelum klik Submit!');
    return { ok: true, message: 'Draf berhasil disisipkan ke editor teks halaman ini.', html };
  }

  // 3. Plain textarea (fallback)
  const textarea = document.querySelector<HTMLTextAreaElement>(
    'textarea:not([disabled]):not([style*="display: none"])',
  );
  if (textarea) {
    textarea.focus();
    textarea.value = content;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('change', { bubbles: true }));
    showToast('Draf disisipkan ke textarea. Silakan periksa sebelum klik Submit!');
    return { ok: true, message: 'Draf berhasil disisipkan ke textarea LMS.', html };
  }

  showToast('Editor jawaban belum terbuka. Klik tombol "Reply" / "Start Assignment" di LMS dulu.', true);
  return {
    ok: false,
    message:
      'Kolom editor belum ditemukan di halaman LMS. Klik "Start Assignment" / "Reply" terlebih dahulu agar editor muncul, lalu ulangi.',
    html,
  };
}

function mountFloatingWidget(): void {
  if (document.getElementById('lms-sm-widget')) return;
  const wrap = document.createElement('div');
  wrap.id = 'lms-sm-widget';
  wrap.className = 'lms-sm-widget';
  wrap.innerHTML = `
    <div class="lms-sm-menu" id="lms-sm-menu" hidden>
      <div class="lms-sm-menu-title">Peta Tugas LMS</div>
      <button type="button" class="lms-sm-btn lms-sm-btn-primary" id="lms-sm-sync-btn">Sync Kursus & Tugas</button>
      <button type="button" class="lms-sm-btn" id="lms-sm-open-btn">Buka Dashboard</button>
    </div>
    <button type="button" class="lms-sm-fab" id="lms-sm-fab" title="Peta Tugas LMS — Ruang GTK Study Copilot">
      <span>Peta LMS</span>
    </button>
  `;
  document.body.appendChild(wrap);

  const fab = wrap.querySelector<HTMLButtonElement>('#lms-sm-fab')!;
  const menu = wrap.querySelector<HTMLDivElement>('#lms-sm-menu')!;
  const syncBtn = wrap.querySelector<HTMLButtonElement>('#lms-sm-sync-btn')!;
  const openBtn = wrap.querySelector<HTMLButtonElement>('#lms-sm-open-btn')!;

  fab.addEventListener('click', () => {
    menu.hidden = !menu.hidden;
  });

  openBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD' });
    menu.hidden = true;
  });

  syncBtn.addEventListener('click', async () => {
    syncBtn.disabled = true;
    syncBtn.textContent = 'Menyinkronkan...';
    try {
      let payload;
      try {
        payload = await syncViaCanvasApi();
      } catch {
        payload = syncViaDomFallback();
      }
      const report = await chrome.runtime.sendMessage({ type: 'SAVE_SYNC_PAYLOAD', payload });
      if (report?.ok) {
        showToast(
          `Sync selesai: ${report.coursesSynced} kursus, ${report.itemsSynced} item, ${report.relationsCreated} relasi.`,
        );
      } else {
        showToast(report?.warnings?.[0] || 'Sync gagal.', true);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal sinkronisasi.', true);
    } finally {
      syncBtn.disabled = false;
      syncBtn.textContent = 'Sync Kursus & Tugas';
      menu.hidden = true;
    }
  });
}

const ALLOWED_CANVAS_ORIGINS = new Set([
  'https://lms.guru.kemendikdasmen.go.id',
  'https://lms-lti.guru.kemendikdasmen.go.id',
]);

if (!window.__LMS_STUDY_MAP_BRIDGE_LOADED__) {
  window.__LMS_STUDY_MAP_BRIDGE_LOADED__ = true;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'RUN_SYNC') {
      (async () => {
        if (!ALLOWED_CANVAS_ORIGINS.has(origin)) {
          sendResponse({
            ok: false,
            source: 'canvas_api',
            courses: [],
            items: [],
            warnings: ['Buka halaman kursus di lms.guru.kemendikdasmen.go.id atau lms-lti.guru.kemendikdasmen.go.id untuk melakukan sync.'],
          });
          return;
        }
        try {
          const payload = await syncViaCanvasApi();
          sendResponse(payload);
        } catch (apiErr) {
          if (apiErr instanceof SessionExpiredError) {
            sendResponse({
              ok: false,
              source: 'canvas_api',
              courses: [],
              items: [],
              warnings: [apiErr.message],
            });
            return;
          }
          const fallback = syncViaDomFallback();
          fallback.warnings.unshift(
            `Canvas API tidak tersedia (${apiErr instanceof Error ? apiErr.message : 'restricted'}).`,
          );
          sendResponse(fallback);
        }
      })();
      return true;
    }
    if (msg?.type === 'INJECT_DRAFT') {
      sendResponse(injectDraftIntoEditor(String(msg.content || ''), Boolean(msg.mainHandled)));
      return false;
    }
    if (msg?.type === 'RENDER_MARKDOWN') {
      sendResponse({ ok: true, html: markdownToSimpleHtml(String(msg.content || '')) });
      return false;
    }
    return false;
  });

  if (ALLOWED_CANVAS_ORIGINS.has(origin)) {
    mountFloatingWidget();
  }
}
