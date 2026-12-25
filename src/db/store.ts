import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type Course,
  type ItemRelation,
  type LmsItem,
  type WorkGuide,
} from '../types';

interface StudyMapDB extends DBSchema {
  courses: {
    key: string;
    value: Course;
  };
  items: {
    key: string;
    value: LmsItem;
    indexes: { 'by-course': string; 'by-status': string };
  };
  relations: {
    key: string;
    value: ItemRelation;
    indexes: { 'by-course': string; 'by-source': string; 'by-target': string };
  };
  guides: {
    key: string;
    value: WorkGuide;
  };
}

let dbPromise: Promise<IDBPDatabase<StudyMapDB>> | null = null;

export function getDb(): Promise<IDBPDatabase<StudyMapDB>> {
  if (!dbPromise) {
    dbPromise = openDB<StudyMapDB>('lms-study-map-db', 1, {
      upgrade(db) {
        db.createObjectStore('courses', { keyPath: 'id' });

        const itemStore = db.createObjectStore('items', { keyPath: 'id' });
        itemStore.createIndex('by-course', 'courseId');
        itemStore.createIndex('by-status', 'status');

        const relStore = db.createObjectStore('relations', { keyPath: 'id' });
        relStore.createIndex('by-course', 'courseId');
        relStore.createIndex('by-source', 'sourceId');
        relStore.createIndex('by-target', 'targetId');

        db.createObjectStore('guides', { keyPath: 'itemId' });
      },
    });
  }
  return dbPromise;
}

export async function getAllCourses(): Promise<Course[]> {
  const db = await getDb();
  return db.getAll('courses');
}

export async function putCourses(courses: Course[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('courses', 'readwrite');
  await Promise.all([...courses.map((c) => tx.store.put(c)), tx.done]);
}

export async function getAllItems(courseId?: string): Promise<LmsItem[]> {
  const db = await getDb();
  if (courseId) {
    return db.getAllFromIndex('items', 'by-course', courseId);
  }
  return db.getAll('items');
}

export async function getItemById(id: string): Promise<LmsItem | undefined> {
  const db = await getDb();
  return db.get('items', id);
}

export async function putItem(item: LmsItem): Promise<void> {
  const db = await getDb();
  await db.put('items', item);
}

/**
 * Merges synced items while preserving user edits (notes, drafts, checklist, extracted PDF text).
 */
export async function mergeSyncedItems(incoming: LmsItem[]): Promise<LmsItem[]> {
  const db = await getDb();
  const tx = db.transaction('items', 'readwrite');
  const mergedList: LmsItem[] = [];

  for (const next of incoming) {
    const existing = await tx.store.get(next.id);
    if (existing) {
      const merged: LmsItem = {
        ...next,
        userNotes: existing.userNotes || next.userNotes,
        draftContent: existing.draftContent || next.draftContent,
        draftUpdatedAt: existing.draftUpdatedAt || next.draftUpdatedAt,
        checklistDone: { ...(next.checklistDone || {}), ...(existing.checklistDone || {}) },
        plainText:
          existing.extractedSource === 'pdf_local' ||
          existing.extractedSource === 'pdf_canvas' ||
          (existing.plainText && existing.plainText.length > (next.plainText?.length || 0))
            ? existing.plainText
            : next.plainText,
        extractedSource:
          existing.extractedSource === 'pdf_local' || existing.extractedSource === 'pdf_canvas'
            ? existing.extractedSource
            : next.extractedSource,
        extractedPages: existing.extractedPages ?? next.extractedPages,
        status:
          next.status === 'graded' || next.status === 'submitted'
            ? next.status
            : existing.status === 'draft_ready' || existing.status === 'in_progress'
              ? existing.status
              : next.status,
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      };
      await tx.store.put(merged);
      mergedList.push(merged);
    } else {
      await tx.store.put(next);
      mergedList.push(next);
    }
  }
  await tx.done;
  return mergedList;
}

/**
 * Removes stale synced Canvas items (e.g., previously duplicated quiz/discussion rows) that are no longer
 * emitted by the latest complete Canvas API sync, while protecting local PDFs and any user-modified items.
 * Also cleans up orphaned relations and work guides referencing removed items.
 */
export async function pruneStaleCourseItems(courseId: string, keepIds: Set<string>): Promise<number> {
  const db = await getDb();
  const existing = await db.getAllFromIndex('items', 'by-course', courseId);
  const rels = await db.getAllFromIndex('relations', 'by-course', courseId);
  const removedIds = new Set<string>();

  const tx = db.transaction(['items', 'relations', 'guides'], 'readwrite');
  const itemStore = tx.objectStore('items');
  const relStore = tx.objectStore('relations');
  const guideStore = tx.objectStore('guides');

  for (const item of existing) {
    if (keepIds.has(item.id)) continue;
    const isLocalPdf = item.extractedSource === 'pdf_local';
    const hasChecklist = Boolean(item.checklistDone && Object.values(item.checklistDone).some(Boolean));
    const hasDownload = Boolean(item.localDownloadedAt || item.localDownloadPath);
    const hasUserContent = Boolean(item.draftContent?.trim() || item.userNotes?.trim());
    if (isLocalPdf || hasChecklist || hasDownload || hasUserContent) continue;
    await itemStore.delete(item.id);
    await guideStore.delete(item.id);
    removedIds.add(item.id);
  }

  if (removedIds.size > 0) {
    for (const rel of rels) {
      if (removedIds.has(rel.sourceId) || removedIds.has(rel.targetId)) {
        await relStore.delete(rel.id);
      }
    }
  }
  await tx.done;
  return removedIds.size;
}

export async function getAllRelations(courseId?: string): Promise<ItemRelation[]> {
  const db = await getDb();
  if (courseId) {
    return db.getAllFromIndex('relations', 'by-course', courseId);
  }
  return db.getAll('relations');
}

export async function putRelation(rel: ItemRelation): Promise<void> {
  const db = await getDb();
  await db.put('relations', rel);
}

export async function deleteRelation(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('relations', id);
}

/**
 * Replaces auto-generated relations for a course while preserving manual & AI relations and user-disabled flags.
 */
export async function mergeAutoRelations(courseId: string, computed: ItemRelation[]): Promise<ItemRelation[]> {
  const db = await getDb();
  const existing = await db.getAllFromIndex('relations', 'by-course', courseId);
  const existingById = new Map(existing.map((r) => [r.id, r]));

  const tx = db.transaction('relations', 'readwrite');
  const keepIds = new Set<string>();

  for (const rel of existing) {
    if (rel.origin === 'manual' || rel.origin === 'ai' || rel.disabled) {
      keepIds.add(rel.id);
    }
  }

  for (const rel of computed) {
    const prev = existingById.get(rel.id);
    if (prev && (prev.origin === 'manual' || prev.origin === 'ai' || prev.disabled)) {
      continue;
    }
    keepIds.add(rel.id);
    await tx.store.put(rel);
  }

  for (const rel of existing) {
    if (!keepIds.has(rel.id)) {
      await tx.store.delete(rel.id);
    }
  }
  await tx.done;

  return db.getAllFromIndex('relations', 'by-course', courseId);
}

export async function getWorkGuide(itemId: string): Promise<WorkGuide | undefined> {
  const db = await getDb();
  return db.get('guides', itemId);
}

export async function getAllWorkGuides(): Promise<WorkGuide[]> {
  const db = await getDb();
  return db.getAll('guides');
}

export async function putWorkGuide(guide: WorkGuide): Promise<void> {
  const db = await getDb();
  await db.put('guides', guide);
}

export async function deleteCourse(courseId: string): Promise<void> {
  const db = await getDb();
  const items = await db.getAllFromIndex('items', 'by-course', courseId);
  const rels = await db.getAllFromIndex('relations', 'by-course', courseId);
  const tx = db.transaction(['courses', 'items', 'relations', 'guides'], 'readwrite');
  await tx.objectStore('courses').delete(courseId);
  for (const item of items) {
    await tx.objectStore('items').delete(item.id);
    await tx.objectStore('guides').delete(item.id);
  }
  for (const rel of rels) {
    await tx.objectStore('relations').delete(rel.id);
  }
  await tx.done;
}

export async function clearAllData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['courses', 'items', 'relations', 'guides'], 'readwrite');
  await Promise.all([
    tx.objectStore('courses').clear(),
    tx.objectStore('items').clear(),
    tx.objectStore('relations').clear(),
    tx.objectStore('guides').clear(),
    tx.done,
  ]);
}

export async function exportFullBackup(): Promise<string> {
  const db = await getDb();
  const [courses, items, relations, guides] = await Promise.all([
    db.getAll('courses'),
    db.getAll('items'),
    db.getAll('relations'),
    db.getAll('guides'),
  ]);
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      courses,
      items,
      relations,
      guides,
    },
    null,
    2,
  );
}

function sanitizeBackupUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

export async function importFullBackup(jsonText: string): Promise<{ courses: number; items: number }> {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.courses) || !Array.isArray(parsed.items)) {
    throw new Error('Format file backup tidak valid.');
  }
  const courses = parsed.courses.filter(
    (c): c is Course =>
      Boolean(c && typeof c === 'object' && typeof (c as Course).id === 'string' && typeof (c as Course).name === 'string'),
  );
  const items = parsed.items.filter(
    (i): i is LmsItem =>
      Boolean(
        i &&
          typeof i === 'object' &&
          typeof (i as LmsItem).id === 'string' &&
          typeof (i as LmsItem).courseId === 'string' &&
          typeof (i as LmsItem).title === 'string',
      ),
  );
  if (courses.length === 0 && parsed.courses.length > 0) {
    throw new Error('Data kursus di dalam backup tidak sesuai skema.');
  }

  const db = await getDb();
  const tx = db.transaction(['courses', 'items', 'relations', 'guides'], 'readwrite');
  for (const c of courses) {
    await tx.objectStore('courses').put({ ...c, url: sanitizeBackupUrl(c.url) });
  }
  for (const i of items) {
    const safeLinks = Array.isArray(i.embeddedLinks)
      ? i.embeddedLinks
          .map((l) => ({ ...l, url: sanitizeBackupUrl(l?.url) }))
          .filter((l) => Boolean(l.url))
      : [];
    await tx.objectStore('items').put({ ...i, url: sanitizeBackupUrl(i.url), embeddedLinks: safeLinks });
  }
  if (Array.isArray(parsed.relations)) {
    for (const r of parsed.relations) {
      if (
        r &&
        typeof r === 'object' &&
        typeof (r as ItemRelation).id === 'string' &&
        typeof (r as ItemRelation).sourceId === 'string' &&
        typeof (r as ItemRelation).targetId === 'string'
      ) {
        await tx.objectStore('relations').put(r as ItemRelation);
      }
    }
  }
  if (Array.isArray(parsed.guides)) {
    for (const g of parsed.guides) {
      if (g && typeof g === 'object' && typeof (g as WorkGuide).itemId === 'string') {
        await tx.objectStore('guides').put(g as WorkGuide);
      }
    }
  }
  await tx.done;
  return { courses: courses.length, items: items.length };
}

// Settings stored in chrome.storage.local (falls back to localStorage in dev preview).
const SETTINGS_KEY = 'lms_study_map_settings_v1';

export async function loadSettings(): Promise<AppSettings> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const result = await chrome.storage.local.get(SETTINGS_KEY);
      return { ...DEFAULT_SETTINGS, ...(result[SETTINGS_KEY] || {}) };
    }
  } catch {
    // Fallback below
  }
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    // Ignore
  }
  return { ...DEFAULT_SETTINGS };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
      return;
    }
  } catch {
    // Fallback below
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// Per-target download & PDF index tracking (covers both direct File items and embedded PDF/Drive links)
const ASSET_TRACKING_KEY = 'lms_study_map_assets_v1';

export interface AssetIndexEntry {
  at: string;
  pages: number;
  status: 'ok' | 'no_text_scan';
}

export interface AssetTrackingState {
  downloadedKeys: Record<string, string>; // key -> relative download path
  indexedKeys: Record<string, AssetIndexEntry>;
}

export async function loadAssetTracking(): Promise<AssetTrackingState> {
  const empty: AssetTrackingState = { downloadedKeys: {}, indexedKeys: {} };
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const result = await chrome.storage.local.get(ASSET_TRACKING_KEY);
      const val = result[ASSET_TRACKING_KEY] as Partial<AssetTrackingState> | undefined;
      return {
        downloadedKeys: val?.downloadedKeys || {},
        indexedKeys: val?.indexedKeys || {},
      };
    }
  } catch {
    // fallback below
  }
  try {
    const raw = localStorage.getItem(ASSET_TRACKING_KEY);
    if (raw) {
      const val = JSON.parse(raw) as Partial<AssetTrackingState>;
      return {
        downloadedKeys: val?.downloadedKeys || {},
        indexedKeys: val?.indexedKeys || {},
      };
    }
  } catch {
    // ignore
  }
  return empty;
}

export async function saveAssetTracking(state: AssetTrackingState): Promise<void> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [ASSET_TRACKING_KEY]: state });
      return;
    }
  } catch {
    // fallback below
  }
  localStorage.setItem(ASSET_TRACKING_KEY, JSON.stringify(state));
}
