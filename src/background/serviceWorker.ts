import {
  getAllItems,
  loadSettings,
  mergeAutoRelations,
  mergeSyncedItems,
  pruneStaleCourseItems,
  putCourses,
} from '../db/store';
import { buildAutoRelations } from '../lib/mapper';
import { checkForExtensionUpdate } from '../lib/updater';
import type { Course, LmsItem, SyncDiff, SyncReport } from '../types';

const ALARM_DEADLINE = 'deadline-reminder';
const ALARM_UPDATE = 'extension-update-check';
const NOTIFIED_KEY = 'lms_study_map_notified_v1';
const NOTIF_URLS_KEY = 'lms_study_map_notif_urls_v1';

const LMS_ORIGINS = [
  'https://lms.guru.kemendikdasmen.go.id',
  'https://lms-lti.guru.kemendikdasmen.go.id',
] as const;

const LMS_URL_PATTERNS = LMS_ORIGINS.map((o) => `${o}/*`);
const GURU_PORTAL_ORIGIN = 'https://guru.kemendikdasmen.go.id';

const ALLOWED_DOWNLOAD_HOST_SUFFIXES = [
  '.kemendikdasmen.go.id',
  '.instructure.com',
  '.googleusercontent.com',
];
const ALLOWED_DOWNLOAD_EXACT_HOSTS = new Set([
  'lms.guru.kemendikdasmen.go.id',
  'lms-lti.guru.kemendikdasmen.go.id',
  'drive.google.com',
  'docs.google.com',
  'cdndata.appgtk.id',
  'canvas-belajar-attachment-production.storage.googleapis.com',
]);

// Path-scoped CDN buckets (avoid allowing arbitrary third-party GCS buckets)
const ALLOWED_DOWNLOAD_PATH_RULES: Array<{ host: string; pathPrefix: string }> = [
  { host: 'storage.googleapis.com', pathPrefix: '/guru-lms-gtk-content-cdn-production/' },
];

function decodeHtmlAmp(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&');
}

function isSignedUrlExpired(parsed: URL): boolean {
  const amzDate = parsed.searchParams.get('X-Amz-Date') || parsed.searchParams.get('X-Goog-Date');
  const amzExpires = parsed.searchParams.get('X-Amz-Expires') || parsed.searchParams.get('X-Goog-Expires');
  if (!amzDate || !amzExpires) return false;
  const m = amzDate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  const ttlSec = Number(amzExpires);
  if (!m || !Number.isFinite(ttlSec) || ttlSec <= 0) return false;
  const issuedMs = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6]),
  );
  return Date.now() > issuedMs + ttlSec * 1000;
}

function isCanvasLmsUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    return (LMS_ORIGINS as readonly string[]).includes(u.origin);
  } catch {
    return false;
  }
}

function isGuruPortalUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    return new URL(rawUrl).origin === GURU_PORTAL_ORIGIN;
  } catch {
    return false;
  }
}

function isAllowedDownloadUrl(rawUrl: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, error: 'URL unduhan kosong.' };
  }
  const decoded = decodeHtmlAmp(rawUrl.trim());
  let parsed: URL;
  try {
    parsed = new URL(decoded);
  } catch {
    return { ok: false, error: 'Format URL unduhan tidak valid.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Hanya URL HTTPS yang diizinkan untuk unduhan otomatis.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL dengan kredensial tidak diizinkan.' };
  }
  const host = parsed.hostname.toLowerCase();
  const hostAllowed =
    ALLOWED_DOWNLOAD_EXACT_HOSTS.has(host) ||
    ALLOWED_DOWNLOAD_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) ||
    ALLOWED_DOWNLOAD_PATH_RULES.some(
      (rule) => host === rule.host && parsed.pathname.startsWith(rule.pathPrefix),
    );
  if (!hostAllowed) {
    return { ok: false, error: `Domain unduhan "${host}" tidak berada dalam daftar aman LMS/Drive.` };
  }
  if (isSignedUrlExpired(parsed)) {
    return {
      ok: false,
      error: 'Tautan unduhan sementara (signed URL) sudah kedaluwarsa — klik Sync ulang atau buka langsung lewat halaman LMS.',
    };
  }
  const isSigned =
    /[?&](?:X-Amz-Signature|X-Goog-Signature)=/i.test(decoded);
  return { ok: true, url: isSigned ? decoded : parsed.toString() };
}

function sanitizeDownloadFilename(raw: unknown): { ok: true; filename: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Nama file unduhan kosong.' };
  }
  if (/[\x00-\x1f\x7f]/.test(raw)) {
    return { ok: false, error: 'Nama file mengandung karakter kontrol tidak valid.' };
  }
  const normalized = raw.replace(/\\/g, '/').trim();
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return { ok: false, error: 'Path absolut tidak diizinkan untuk nama file unduhan.' };
  }
  const rawSegments = normalized.split('/');
  const cleanSegments: string[] = [];
  for (const seg of rawSegments) {
    const trimmed = seg.trim();
    if (!trimmed || trimmed === '.' || trimmed === '..') {
      if (trimmed === '..') {
        return { ok: false, error: 'Path traversal (..) tidak diizinkan.' };
      }
      continue;
    }
    const safe = trimmed
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[._]+|[._]+$/g, '')
      .slice(0, 80);
    if (!safe) {
      return { ok: false, error: 'Segmen nama file tidak valid.' };
    }
    cleanSegments.push(safe);
  }
  if (cleanSegments.length < 2 || cleanSegments.length > 5) {
    return { ok: false, error: 'Struktur folder unduhan tidak valid.' };
  }
  return { ok: true, filename: cleanSegments.join('/') };
}

async function findLmsTabsByOrigin(): Promise<chrome.tabs.Tab[]> {
  const tabs = await chrome.tabs.query({ url: LMS_URL_PATTERNS });
  const byOrigin = new Map<string, chrome.tabs.Tab>();
  // Prefer active tab within each origin
  const sorted = [...tabs].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
  for (const t of sorted) {
    if (!t.url || t.id === undefined) continue;
    try {
      const origin = new URL(t.url).origin;
      if (!byOrigin.has(origin)) byOrigin.set(origin, t);
    } catch {
      // ignore invalid URL
    }
  }
  return Array.from(byOrigin.values());
}

async function openDashboard(hash = ''): Promise<void> {
  const baseUrl = chrome.runtime.getURL('dashboard.html');
  const targetUrl = hash ? `${baseUrl}#${hash}` : baseUrl;
  const existing = await chrome.tabs.query({ url: `${baseUrl}*` });
  if (existing.length > 0 && existing[0].id !== undefined) {
    await chrome.tabs.update(existing[0].id, { active: true, url: targetUrl });
    if (existing[0].windowId !== undefined) {
      await chrome.windows.update(existing[0].windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url: targetUrl });
}

interface CourseEndpointCompleteness {
  modulesOk: boolean;
  assignmentsOk: boolean;
  truncated: boolean;
}

interface RawSyncPayload {
  ok: boolean;
  source: 'canvas_api' | 'dom_fallback';
  courses: Course[];
  items: LmsItem[];
  warnings: string[];
  error?: string;
  completeEndpoints?: Record<string, CourseEndpointCompleteness>;
}

function isValidRawSyncPayload(value: unknown): value is RawSyncPayload {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<RawSyncPayload>;
  if (typeof p.ok !== 'boolean') return false;
  if (!p.ok) return true;
  if (p.source !== 'canvas_api' && p.source !== 'dom_fallback') return false;
  if (!Array.isArray(p.courses) || !Array.isArray(p.items)) return false;
  const coursesValid = p.courses.every(
    (c) => c && typeof c === 'object' && typeof c.id === 'string' && typeof c.name === 'string',
  );
  const itemsValid = p.items.every(
    (i) => i && typeof i === 'object' && typeof i.id === 'string' && typeof i.courseId === 'string',
  );
  return coursesValid && itemsValid;
}

function computeSyncDiff(
  existingItems: LmsItem[],
  incomingItems: LmsItem[],
  courseIds: Set<string>,
): SyncDiff {
  const existingForCourses = existingItems.filter((i) => courseIds.has(i.courseId));
  const existingById = new Map(existingForCourses.map((i) => [i.id, i]));
  const coursesWithPriorData = new Set(existingForCourses.map((i) => i.courseId));

  const addedTasks: string[] = [];
  const dueChanged: Array<{ title: string; oldDueAt?: string; newDueAt?: string }> = [];
  const newlyCompleted: string[] = [];

  for (const next of incomingItems) {
    if (!next.isTask) continue;
    const prev = existingById.get(next.id);
    if (!prev) {
      // Only report as "new task" on re-syncs of a course that already existed locally
      if (coursesWithPriorData.has(next.courseId)) {
        addedTasks.push(next.title);
      }
      continue;
    }
    const prevDue = prev.dueAt ? new Date(prev.dueAt).getTime() : 0;
    const nextDue = next.dueAt ? new Date(next.dueAt).getTime() : 0;
    if (prevDue !== nextDue && (prev.dueAt || next.dueAt)) {
      dueChanged.push({ title: next.title, oldDueAt: prev.dueAt, newDueAt: next.dueAt });
    }
    const wasDone = prev.status === 'submitted' || prev.status === 'graded';
    const isNowDone = next.status === 'submitted' || next.status === 'graded';
    if (!wasDone && isNowDone) {
      newlyCompleted.push(next.title);
    }
  }

  return { addedTasks, dueChanged, newlyCompleted, removedCount: 0 };
}

async function checkDeadlineReminders(): Promise<void> {
  const settings = await loadSettings();
  if (!settings.enableDeadlineAlerts) return;

  const items = await getAllItems();
  const now = Date.now();

  const stored = await chrome.storage.local.get([NOTIFIED_KEY, NOTIF_URLS_KEY]);
  const notified: Record<string, number> = (stored[NOTIFIED_KEY] as Record<string, number>) || {};
  const notifUrls: Record<string, string> = (stored[NOTIF_URLS_KEY] as Record<string, string>) || {};

  // Clean old keys (> 7 days)
  const cutoff = now - 7 * 24 * 60 * 60 * 1000;
  for (const [k, ts] of Object.entries(notified)) {
    if (ts < cutoff) delete notified[k];
  }

  let changed = false;
  for (const item of items) {
    if (!item.isTask || !item.dueAt) continue;
    if (item.status === 'submitted' || item.status === 'graded') continue;

    const dueMs = new Date(item.dueAt).getTime();
    if (Number.isNaN(dueMs) || dueMs <= now) continue;

    const diffHours = (dueMs - now) / (60 * 60 * 1000);
    let bucket: '3h' | '24h' | null = null;
    if (diffHours <= 3) bucket = '3h';
    else if (diffHours <= 24) bucket = '24h';
    if (!bucket) continue;

    const flagKey = `${item.id}|${item.dueAt}|${bucket}`;
    if (notified[flagKey]) continue;

    const notifId = `lms-due-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const dueLabel = new Date(dueMs).toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    try {
      await chrome.notifications.create(notifId, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon128.png'),
        title:
          bucket === '3h'
            ? `Mendesak (< 3 jam): ${item.title.slice(0, 60)}`
            : `Pengingat H-1 (< 24 jam): ${item.title.slice(0, 60)}`,
        message: `Tenggat: ${dueLabel}. Klik untuk membuka tugas & panduan pengerjaan.`,
        priority: bucket === '3h' ? 2 : 1,
      });
      notified[flagKey] = now;
      if (item.url && item.url.startsWith('https://')) {
        notifUrls[notifId] = item.url;
      }
      changed = true;
    } catch {
      // Ignore notification permission / OS errors gracefully
    }
  }

  if (changed) {
    await chrome.storage.local.set({ [NOTIFIED_KEY]: notified, [NOTIF_URLS_KEY]: notifUrls });
  }
}

async function runScheduledUpdateCheck(): Promise<void> {
  const settings = await loadSettings();
  if (!settings.enableUpdateCheck) return;
  await checkForExtensionUpdate(settings.updateManifestUrl, false);
}

async function ensureAlarms(): Promise<void> {
  const existingDeadline = await chrome.alarms.get(ALARM_DEADLINE);
  if (!existingDeadline) {
    chrome.alarms.create(ALARM_DEADLINE, { periodInMinutes: 30, delayInMinutes: 2 });
  }
  const existingUpdate = await chrome.alarms.get(ALARM_UPDATE);
  if (!existingUpdate) {
    chrome.alarms.create(ALARM_UPDATE, { periodInMinutes: 1440, delayInMinutes: 5 });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarms().catch(() => {});
  runScheduledUpdateCheck().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarms().catch(() => {});
  checkDeadlineReminders().catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_DEADLINE) {
    checkDeadlineReminders().catch(() => {});
  } else if (alarm.name === ALARM_UPDATE) {
    runScheduledUpdateCheck().catch(() => {});
  }
});

chrome.notifications.onClicked.addListener(async (notifId) => {
  const stored = await chrome.storage.local.get(NOTIF_URLS_KEY);
  const notifUrls: Record<string, string> = (stored[NOTIF_URLS_KEY] as Record<string, string>) || {};
  const url = notifUrls[notifId];
  if (url && url.startsWith('https://')) {
    await chrome.tabs.create({ url });
  } else {
    await openDashboard('');
  }
  delete notifUrls[notifId];
  await chrome.storage.local.set({ [NOTIF_URLS_KEY]: notifUrls });
  chrome.notifications.clear(notifId);
});

async function persistSyncPayload(payload: RawSyncPayload): Promise<SyncReport> {
  if (!payload.ok) {
    return {
      ok: false,
      source: payload.source || 'canvas_api',
      coursesSynced: 0,
      itemsSynced: 0,
      relationsCreated: 0,
      warnings: payload.warnings?.length ? payload.warnings : [payload.error || 'Sinkronisasi gagal.'],
      syncedAt: new Date().toISOString(),
    };
  }

  const courseIds = new Set(payload.courses.map((c) => c.id));
  const existingBefore = await getAllItems();
  const diff = computeSyncDiff(existingBefore, payload.items, courseIds);

  await putCourses(payload.courses);
  const merged = await mergeSyncedItems(payload.items);

  const warnings = [...(payload.warnings || [])];
  let removedCount = 0;
  if (payload.source === 'canvas_api') {
    for (const course of payload.courses) {
      const completeness = payload.completeEndpoints?.[course.id];
      const safeToPrune =
        Boolean(completeness?.modulesOk) &&
        Boolean(completeness?.assignmentsOk) &&
        !completeness?.truncated;
      if (!safeToPrune) {
        warnings.push(
          `Pembersihan duplikat dilewati untuk "${course.name}" karena sebagian endpoint gagal/terpotong saat sync.`,
        );
        continue;
      }
      const freshIds = new Set(
        payload.items.filter((i) => i.courseId === course.id).map((i) => i.id),
      );
      removedCount += await pruneStaleCourseItems(course.id, freshIds);
    }
  }
  diff.removedCount = removedCount;

  let relationsCreated = 0;
  for (const course of payload.courses) {
    const courseItems = merged.filter((i) => i.courseId === course.id);
    const autoRels = buildAutoRelations(course.id, courseItems);
    const saved = await mergeAutoRelations(course.id, autoRels);
    relationsCreated += saved.length;
  }

  checkDeadlineReminders().catch(() => {});

  return {
    ok: true,
    source: payload.source,
    coursesSynced: payload.courses.length,
    itemsSynced: merged.length,
    relationsCreated,
    warnings,
    diff,
    syncedAt: new Date().toISOString(),
  };
}

async function sendMessageWithInject(tabId: number, message: unknown): Promise<unknown> {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/lmsBridge.js'],
    });
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['content/lmsBridge.css'],
    });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function triggerSyncOnTabs(tabId?: number): Promise<SyncReport> {
  let targetTabs: chrome.tabs.Tab[] = [];
  if (tabId !== undefined) {
    const single = await chrome.tabs.get(tabId).catch(() => undefined);
    if (single) targetTabs = [single];
  } else {
    targetTabs = await findLmsTabsByOrigin();
  }

  if (targetTabs.length === 0) {
    const portalTabs = await chrome.tabs.query({ url: [`${GURU_PORTAL_ORIGIN}/*`] });
    if (portalTabs.length > 0) {
      return {
        ok: false,
        source: 'canvas_api',
        coursesSynced: 0,
        itemsSynced: 0,
        relationsCreated: 0,
        warnings: [
          'Tab yang terbuka adalah portal guru.kemendikdasmen.go.id (bukan halaman kursus LMS Canvas). Silakan masuk ke salah satu kursus (lms.guru.kemendikdasmen.go.id atau lms-lti.guru.kemendikdasmen.go.id) terlebih dahulu.',
        ],
        syncedAt: new Date().toISOString(),
      };
    }
    return {
      ok: false,
      source: 'canvas_api',
      coursesSynced: 0,
      itemsSynced: 0,
      relationsCreated: 0,
      warnings: [
        `Tab LMS tidak ditemukan. Silakan buka ${LMS_ORIGINS[0]} atau ${LMS_ORIGINS[1]} dan login terlebih dahulu.`,
      ],
      syncedAt: new Date().toISOString(),
    };
  }

  let coursesSynced = 0;
  let itemsSynced = 0;
  let relationsCreated = 0;
  const combinedDiff: SyncDiff = {
    addedTasks: [],
    dueChanged: [],
    newlyCompleted: [],
    removedCount: 0,
  };
  let anyOk = false;
  let usedSource: 'canvas_api' | 'dom_fallback' = 'canvas_api';
  const warnings: string[] = [];

  for (const targetTab of targetTabs) {
    if (targetTab.id === undefined) continue;
    if (isGuruPortalUrl(targetTab.url)) {
      warnings.push(
        'Tab portal guru.kemendikdasmen.go.id dilewati. Buka halaman kursus di lms.guru.kemendikdasmen.go.id atau lms-lti.guru.kemendikdasmen.go.id.',
      );
      continue;
    }
    if (!isCanvasLmsUrl(targetTab.url)) {
      warnings.push(`Tab "${targetTab.url || 'unknown'}" bukan domain LMS Canvas yang didukung.`);
      continue;
    }

    try {
      const response = await sendMessageWithInject(targetTab.id, { type: 'RUN_SYNC' });
      if (!isValidRawSyncPayload(response)) {
        warnings.push('Format data sync dari tab LMS tidak valid.');
        continue;
      }
      const rep = await persistSyncPayload(response);
      if (rep.ok) {
        anyOk = true;
        coursesSynced += rep.coursesSynced;
        itemsSynced += rep.itemsSynced;
        relationsCreated += rep.relationsCreated;
        if (rep.diff) {
          combinedDiff.addedTasks.push(...rep.diff.addedTasks);
          combinedDiff.dueChanged.push(...rep.diff.dueChanged);
          combinedDiff.newlyCompleted.push(...rep.diff.newlyCompleted);
          combinedDiff.removedCount += rep.diff.removedCount;
        }
        if (rep.source === 'dom_fallback') usedSource = 'dom_fallback';
      }
      warnings.push(...rep.warnings);
    } catch (err) {
      warnings.push(
        err instanceof Error
          ? err.message
          : 'Gagal berkomunikasi dengan tab LMS. Muat ulang (refresh) tab LMS Anda lalu coba lagi.',
      );
    }
  }

  return {
    ok: anyOk,
    source: usedSource,
    coursesSynced,
    itemsSynced,
    relationsCreated,
    warnings,
    diff: anyOk ? combinedDiff : undefined,
    syncedAt: new Date().toISOString(),
  };
}

async function injectDraftIntoLms(
  targetUrl: string | undefined,
  content: string,
): Promise<{ ok: boolean; message: string }> {
  let targetOrigin: string | undefined;
  let targetPathKey: string | undefined;
  if (targetUrl) {
    try {
      const u = new URL(targetUrl);
      if (!(LMS_ORIGINS as readonly string[]).includes(u.origin)) {
        return { ok: false, message: 'URL tugas tujuan bukan domain LMS Ruang GTK yang diizinkan.' };
      }
      targetOrigin = u.origin;
      targetPathKey = `${u.origin}${u.pathname}`.replace(/\/$/, '');
    } catch {
      return { ok: false, message: 'URL tugas tujuan tidak valid.' };
    }
  }

  const tabs = await chrome.tabs.query({ url: LMS_URL_PATTERNS });
  let targetTab = targetPathKey
    ? tabs.find((t) => {
        if (!t.url) return false;
        try {
          const tu = new URL(t.url);
          return `${tu.origin}${tu.pathname}`.replace(/\/$/, '') === targetPathKey;
        } catch {
          return false;
        }
      })
    : undefined;

  if (!targetTab && targetOrigin) {
    // Only fall back to another tab on the SAME LMS origin
    const sameOriginTabs = tabs.filter((t) => {
      try {
        return t.url ? new URL(t.url).origin === targetOrigin : false;
      } catch {
        return false;
      }
    });
    targetTab = sameOriginTabs.find((t) => t.active) || sameOriginTabs[0];
  } else if (!targetTab && !targetOrigin) {
    targetTab = tabs.find((t) => t.active) || tabs[0];
  }

  if (!targetTab || targetTab.id === undefined) {
    if (targetUrl) {
      await chrome.tabs.create({ url: targetUrl });
      return {
        ok: false,
        message: 'Tab tugas LMS baru dibuka. Setelah halaman selesai dimuat, klik tombol "Sisipkan ke Editor LMS" lagi.',
      };
    }
    return { ok: false, message: 'Tidak ada tab LMS yang terbuka.' };
  }

  await chrome.tabs.update(targetTab.id, { active: true });
  try {
    // 1. Render safe HTML via content script markdown parser (supports lists, tables, links, blockquotes, bold/italic)
    const rendered = (await sendMessageWithInject(targetTab.id, {
      type: 'RENDER_MARKDOWN',
      content,
    })) as { ok?: boolean; html?: string };
    const html = rendered?.html || '';

    // 2. Try updating TinyMCE directly in the page's MAIN world so Canvas internal editor state & form sync cleanly!
    let mainHandled = false;
    if (html) {
      try {
        const execResults = await chrome.scripting.executeScript({
          target: { tabId: targetTab.id },
          world: 'MAIN',
          args: [html],
          func: (safeHtml: string) => {
            const win = window as unknown as {
              tinymce?: {
                activeEditor?: {
                  id?: string;
                  isHidden?: () => boolean;
                  focus?: () => void;
                  setContent: (h: string) => void;
                  setDirty?: (dirty: boolean) => void;
                  fire?: (event: string) => void;
                  save?: () => void;
                };
                editors?: Array<{
                  id?: string;
                  isHidden?: () => boolean;
                  focus?: () => void;
                  setContent: (h: string) => void;
                  setDirty?: (dirty: boolean) => void;
                  fire?: (event: string) => void;
                  save?: () => void;
                }>;
                triggerSave?: () => void;
              };
            };
            const tmce = win.tinymce;
            if (!tmce) return false;
            const visibleEditor =
              (tmce.activeEditor && (!tmce.activeEditor.isHidden || !tmce.activeEditor.isHidden())
                ? tmce.activeEditor
                : undefined) ||
              (tmce.editors || []).find((ed) => ed && (!ed.isHidden || !ed.isHidden()));
            if (!visibleEditor) return false;
            visibleEditor.focus?.();
            visibleEditor.setContent(safeHtml);
            visibleEditor.setDirty?.(true);
            visibleEditor.fire?.('input');
            visibleEditor.fire?.('change');
            visibleEditor.save?.();
            tmce.triggerSave?.();
            return true;
          },
        });
        mainHandled = Boolean(execResults?.[0]?.result);
      } catch {
        mainHandled = false;
      }
    }

    const res = (await sendMessageWithInject(targetTab.id, {
      type: 'INJECT_DRAFT',
      content,
      mainHandled,
    })) as { ok: boolean; message: string };
    return res;
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal menyisipkan draf ke tab LMS.',
    };
  }
}

async function waitForDownloadOutcome(
  downloadId: number,
  expectedFilename: string,
  timeoutMs = 20_000,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { ok: true } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(onChanged);
      resolve(res);
    };

    const evaluateItem = (item: chrome.downloads.DownloadItem) => {
      if (item.state === 'interrupted') {
        const errCode = item.error || 'NETWORK_ERROR';
        const hint =
          errCode === 'SERVER_UNAUTHORIZED' || errCode === 'SERVER_FORBIDDEN'
            ? ' (akses ditolak / sesi LMS habis / link sementara kedaluwarsa — buka lewat halaman LMS atau Sync ulang)'
            : '';
        finish({ ok: false, error: `Unduhan terhenti (${errCode})${hint}.` });
        return;
      }
      if (item.state === 'complete') {
        const mime = (item.mime || '').toLowerCase();
        const expectsBinaryDoc = /\.(pdf|docx?|pptx?|xlsx?|zip)$/i.test(expectedFilename);
        if (expectsBinaryDoc && mime.includes('text/html')) {
          finish({
            ok: false,
            error: 'Server mengirim halaman HTML (login/izin Google Drive terkunci), bukan file asli.',
          });
          return;
        }
        finish({ ok: true });
      }
    };

    const onChanged = (delta: chrome.downloads.DownloadDelta) => {
      if (delta.id !== downloadId) return;
      if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') {
        chrome.downloads.search({ id: downloadId }, (items) => {
          if (items[0]) evaluateItem(items[0]);
          else finish({ ok: true });
        });
      }
    };

    const timer = setTimeout(() => {
      // Download is still progressing in background (e.g., large file) — don't falsely fail it
      finish({ ok: true });
    }, timeoutMs);

    chrome.downloads.onChanged.addListener(onChanged);
    chrome.downloads.search({ id: downloadId }, (items) => {
      if (items[0]) evaluateItem(items[0]);
    });
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    // Reject messages from outside this extension
    if (sender.id !== chrome.runtime.id) {
      sendResponse({ ok: false, error: 'Pengirim pesan tidak diizinkan.' });
      return;
    }

    // In MV3, popup.html has no sender.tab while dashboard.html (open in a tab) HAS sender.tab
    // with sender.url === 'chrome-extension://<id>/dashboard.html'.
    const extBaseUrl = chrome.runtime.getURL('');
    const fromExtensionPage = sender.tab
      ? Boolean(sender.url?.startsWith(extBaseUrl))
      : Boolean(!sender.url || sender.url.startsWith(extBaseUrl));
    const fromAllowedLmsTab = Boolean(sender.tab && isCanvasLmsUrl(sender.tab.url));

    switch (msg?.type) {
      case 'OPEN_DASHBOARD':
        if (!fromExtensionPage && !fromAllowedLmsTab) {
          sendResponse({ ok: false, error: 'Akses ditolak.' });
          break;
        }
        await openDashboard(typeof msg.hash === 'string' ? msg.hash : '');
        sendResponse({ ok: true });
        break;

      case 'SYNC_FROM_DASHBOARD':
      case 'SYNC_FROM_POPUP': {
        if (!fromExtensionPage) {
          sendResponse({ ok: false, error: 'Aksi ini hanya diizinkan dari halaman ekstensi.' });
          break;
        }
        const safeTabId = typeof msg.tabId === 'number' ? msg.tabId : undefined;
        const report = await triggerSyncOnTabs(safeTabId);
        sendResponse(report);
        break;
      }

      case 'SAVE_SYNC_PAYLOAD': {
        if (!fromExtensionPage && !fromAllowedLmsTab) {
          sendResponse({ ok: false, error: 'Pengirim sinkronisasi tidak diizinkan.' });
          break;
        }
        if (!isValidRawSyncPayload(msg.payload)) {
          sendResponse({ ok: false, error: 'Payload sinkronisasi tidak valid.' });
          break;
        }
        const report = await persistSyncPayload(msg.payload);
        sendResponse(report);
        break;
      }

      case 'INJECT_DRAFT_TO_LMS': {
        if (!fromExtensionPage) {
          sendResponse({ ok: false, error: 'Aksi ini hanya diizinkan dari Dashboard ekstensi.' });
          break;
        }
        const res = await injectDraftIntoLms(
          typeof msg.targetUrl === 'string' ? msg.targetUrl : undefined,
          String(msg.content || ''),
        );
        sendResponse(res);
        break;
      }

      case 'DOWNLOAD_SINGLE_FILE': {
        if (!fromExtensionPage) {
          sendResponse({ ok: false, error: 'Unduhan otomatis hanya diizinkan dari Dashboard ekstensi.' });
          break;
        }
        const validUrl = isAllowedDownloadUrl(msg.url);
        if (!validUrl.ok) {
          sendResponse({ ok: false, error: validUrl.error });
          break;
        }
        const validPath = sanitizeDownloadFilename(msg.filename);
        if (!validPath.ok) {
          sendResponse({ ok: false, error: validPath.error });
          break;
        }
        const conflictAction: `${chrome.downloads.FilenameConflictAction}` =
          msg.conflictAction === 'overwrite' ? 'overwrite' : 'uniquify';
        try {
          const downloadId = await chrome.downloads.download({
            url: validUrl.url,
            filename: validPath.filename,
            conflictAction,
            saveAs: false,
          });
          const outcome = await waitForDownloadOutcome(downloadId, validPath.filename);
          if (!outcome.ok) {
            sendResponse({ ok: false, error: outcome.error, downloadId });
            break;
          }
          sendResponse({ ok: true, downloadId });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Chrome menolak memulai unduhan.',
          });
        }
        break;
      }

      case 'CHECK_UPDATE': {
        if (!fromExtensionPage) {
          sendResponse({ ok: false, error: 'Aksi ini hanya diizinkan dari halaman ekstensi.' });
          break;
        }
        const settings = await loadSettings();
        const info = await checkForExtensionUpdate(settings.updateManifestUrl, Boolean(msg.force));
        sendResponse(info);
        break;
      }

      case 'TEST_DEADLINE_CHECK': {
        if (!fromExtensionPage) {
          sendResponse({ ok: false, error: 'Aksi ini hanya diizinkan dari halaman ekstensi.' });
          break;
        }
        await checkDeadlineReminders();
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: 'Pesan tidak dikenal.' });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
  });
  return true;
});
