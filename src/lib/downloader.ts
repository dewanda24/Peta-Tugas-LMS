import type { Course, EmbeddedLink, LmsItem } from '../types';
import { extractTextFromCanvasPdfUrl } from './pdfReader';
import type { AssetIndexEntry, AssetTrackingState } from '../db/store';

export type DownloadScope = 'all' | 'pdf' | 'lk_doc';

export interface DownloadTarget {
  key: string;
  itemId?: string; // If linked directly to an LmsItem (kind: 'file')
  parentItemTitle?: string;
  title: string;
  filename: string;
  url: string;
  originalUrl: string;
  isPdf: boolean;
  isLkOrDoc: boolean;
  isExternalDrive: boolean;
  topicNumber?: number;
  moduleName?: string;
  alreadyDownloaded: boolean;
  alreadyIndexed: boolean;
  sourceItem?: LmsItem;
}

export interface BatchDownloadResult {
  total: number;
  downloaded: number;
  skipped: number;
  failed: Array<{ title: string; url: string; reason: string }>;
}

export interface BatchIndexResult {
  total: number;
  indexed: number;
  skipped: number;
  scannedCount: number;
  sessionExpired: boolean;
  failed: Array<{ title: string; url: string; reason: string }>;
}

export function sanitizeSegment(input: string, maxLen = 64): string {
  const cleaned = input
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return (cleaned || 'file').slice(0, maxLen);
}

function ensureExtension(filename: string, url: string, fallbackExt = ''): string {
  const hasExt = /\.[a-z0-9]{2,5}$/i.test(filename);
  if (hasExt) return filename;
  const fromUrl = url.match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
  if (fromUrl) return `${filename}.${fromUrl[1].toLowerCase()}`;
  return fallbackExt ? `${filename}.${fallbackExt}` : filename;
}

/**
 * Converts Canvas file URLs and Google Drive/Docs links into direct download URLs when possible.
 */
export function resolveDownloadUrl(
  rawUrl: string,
  hintKind?: EmbeddedLink['kind'],
): { url: string; fallbackExt: string; isExternalDrive: boolean } {
  const url = rawUrl
    .trim()
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&');

  // Preserve pre-signed S3/GCS URLs verbatim (mutating query params breaks signature)
  if (/[?&](?:X-Amz-Signature|X-Goog-Signature)=/i.test(url)) {
    return {
      url,
      fallbackExt: hintKind === 'pdf' ? 'pdf' : hintKind === 'doc' ? 'docx' : '',
      isExternalDrive: false,
    };
  }

  // Canvas file link (including /preview, /download, or bare /files/:id) -> /files/:id/download?download_frd=1
  const canvasFileMatch = url.match(/^(https?:\/\/[^?#]+?\/courses\/\d+\/files\/\d+)(?:\/(?:preview|download))?(?:\?(.*))?$/i);
  if (canvasFileMatch) {
    const base = canvasFileMatch[1];
    const query = canvasFileMatch[2] || '';
    const params = new URLSearchParams(query);
    params.delete('wrap');
    params.delete('inline');
    params.delete('embedded');
    params.set('download_frd', '1');
    return {
      url: `${base}/download?${params.toString()}`,
      fallbackExt: 'pdf',
      isExternalDrive: false,
    };
  }
  const bareFileMatch = url.match(/^(https?:\/\/[^?#]+?\/files\/\d+)(?:\/(?:preview|download))?(?:\?(.*))?$/i);
  if (bareFileMatch) {
    const base = bareFileMatch[1];
    const params = new URLSearchParams(bareFileMatch[2] || '');
    params.delete('wrap');
    params.delete('inline');
    params.delete('embedded');
    params.set('download_frd', '1');
    return {
      url: `${base}/download?${params.toString()}`,
      fallbackExt: 'pdf',
      isExternalDrive: false,
    };
  }

  // Google Drive file link: /file/d/{ID}/... OR ?id={ID} (open?id= / uc?id=)
  const driveMatch =
    url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
    url.match(/drive\.google\.com\/(?:open|uc)\?[^#]*\bid=([a-zA-Z0-9_-]+)/i);
  if (driveMatch) {
    return {
      url: `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`,
      fallbackExt: 'pdf',
      isExternalDrive: true,
    };
  }

  // Google Docs: export as .docx
  const docMatch = url.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/i);
  if (docMatch) {
    return {
      url: `https://docs.google.com/document/d/${docMatch[1]}/export?format=docx`,
      fallbackExt: 'docx',
      isExternalDrive: true,
    };
  }

  // Google Slides: export as .pptx
  const slideMatch = url.match(/docs\.google\.com\/presentation\/d\/([a-zA-Z0-9_-]+)/i);
  if (slideMatch) {
    return {
      url: `https://docs.google.com/presentation/d/${slideMatch[1]}/export/pptx`,
      fallbackExt: 'pptx',
      isExternalDrive: true,
    };
  }

  // Google Sheets: export as .xlsx
  const sheetMatch = url.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/i);
  if (sheetMatch) {
    return {
      url: `https://docs.google.com/spreadsheets/d/${sheetMatch[1]}/export?format=xlsx`,
      fallbackExt: 'xlsx',
      isExternalDrive: true,
    };
  }

  return {
    url,
    fallbackExt: hintKind === 'pdf' ? 'pdf' : hintKind === 'doc' ? 'docx' : '',
    isExternalDrive: /drive\.google|docs\.google/i.test(url),
  };
}

/**
 * Collects all downloadable materials & LK attachments from a course (both direct Canvas File items
 * and embedded PDF/DOC/Drive links inside assignments, LK, pages, and discussions).
 */
export function collectDownloadTargets(
  items: LmsItem[],
  scope: DownloadScope = 'all',
  topicFilter = 'all',
  tracking?: AssetTrackingState,
): DownloadTarget[] {
  const targets: DownloadTarget[] = [];
  const seenKeys = new Set<string>();
  const dlKeys = tracking?.downloadedKeys || {};
  const idxKeys = tracking?.indexedKeys || {};

  const matchesTopic = (item: LmsItem) => {
    if (topicFilter === 'all') return true;
    return `Topik ${item.topicNumber}` === topicFilter;
  };

  // 1. Direct file items from Canvas modules/files
  for (const item of items) {
    if (item.kind !== 'file' || !item.url || !matchesTopic(item)) continue;
    const resolved = resolveDownloadUrl(item.url, 'canvas_file');
    const dedupeKey = item.canvasId ? `canvas-file:${item.canvasId}` : resolved.url.toLowerCase();
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const rawName = item.fileName || item.title;
    const mime = (item.mimeType || '').toLowerCase();
    const isPdf = /\.pdf$/i.test(rawName) || mime.includes('pdf') || item.category === 'materi_pdf';
    const isLkOrDoc =
      /\.(docx?|pptx?|xlsx?|rtf)$/i.test(rawName) ||
      /\b(lk|lembar kerja|lkpd|template|format|rubrik)\b/i.test(`${item.title} ${rawName}`);

    targets.push({
      key: dedupeKey,
      itemId: item.id,
      title: item.title,
      filename: ensureExtension(sanitizeSegment(rawName, 80), resolved.url, isPdf ? 'pdf' : resolved.fallbackExt),
      url: resolved.url,
      originalUrl: item.url,
      isPdf,
      isLkOrDoc,
      isExternalDrive: resolved.isExternalDrive,
      topicNumber: item.topicNumber,
      moduleName: item.moduleName,
      alreadyDownloaded: Boolean(dlKeys[dedupeKey] || item.localDownloadedAt),
      alreadyIndexed: Boolean(
        idxKeys[dedupeKey] || item.extractedSource === 'pdf_canvas' || item.extractedSource === 'pdf_local',
      ),
      sourceItem: item,
    });
  }

  // 2. Embedded PDF / DOC / Drive / Canvas file links inside assignments, LK, pages, discussions
  for (const item of items) {
    if (!matchesTopic(item)) continue;
    for (const link of item.embeddedLinks || []) {
      if (!['canvas_file', 'pdf', 'doc', 'drive'].includes(link.kind)) continue;
      const resolved = resolveDownloadUrl(link.url, link.kind);
      const dedupeKey = link.canvasFileId ? `canvas-file:${link.canvasFileId}` : resolved.url.toLowerCase();
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const labelName = link.label && link.label.length < 80 ? link.label : 'lampiran';
      const isPdf =
        link.kind === 'pdf' ||
        /\.pdf($|\?)/i.test(`${link.url} ${labelName}`) ||
        (link.kind === 'canvas_file' && !/\.(docx?|pptx?|xlsx?|zip)$/i.test(labelName));
      const isLkOrDoc =
        link.kind === 'doc' ||
        /\.(docx?|pptx?|xlsx?)($|\?)/i.test(`${link.url} ${labelName}`) ||
        /\b(lk|lembar kerja|lkpd|template|format)\b/i.test(`${labelName} ${item.title}`);

      targets.push({
        key: dedupeKey,
        itemId: item.id,
        parentItemTitle: item.title,
        title: `${labelName} (dari: ${item.title.slice(0, 32)})`,
        filename: ensureExtension(sanitizeSegment(labelName, 80), resolved.url, isPdf ? 'pdf' : resolved.fallbackExt),
        url: resolved.url,
        originalUrl: link.url,
        isPdf,
        isLkOrDoc,
        isExternalDrive: resolved.isExternalDrive,
        topicNumber: item.topicNumber,
        moduleName: item.moduleName,
        alreadyDownloaded: Boolean(dlKeys[dedupeKey]),
        alreadyIndexed: Boolean(idxKeys[dedupeKey]),
        sourceItem: item,
      });
    }
  }

  // 3. Direct ExternalUrl module items pointing to Google Drive / Docs / PDF / DOCX / PPTX / XLSX
  for (const item of items) {
    if (item.kind !== 'external_url' || !item.url || !matchesTopic(item)) continue;
    const isDownloadableExt = /\.(pdf|docx?|pptx?|xlsx?)($|\?)/i.test(item.url);
    const isDrive = /(drive\.google\.com|docs\.google\.com)/i.test(item.url);
    const isCanvasFile = /\/files\/\d+/i.test(item.url);
    if (!isDownloadableExt && !isDrive && !isCanvasFile) continue;

    const resolved = resolveDownloadUrl(item.url, isDrive ? 'drive' : isCanvasFile ? 'canvas_file' : 'pdf');
    const dedupeKey = resolved.url.toLowerCase();
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const isPdf = /\.pdf($|\?)/i.test(`${item.url} ${item.title}`) || (isDrive && !/document|presentation|spreadsheet/i.test(item.url));
    const isLkOrDoc =
      /\.(docx?|pptx?|xlsx?)($|\?)/i.test(`${item.url} ${item.title}`) ||
      /document|presentation|spreadsheet/i.test(item.url) ||
      /\b(lk|lembar kerja|lkpd|template|format)\b/i.test(item.title);

    targets.push({
      key: dedupeKey,
      itemId: item.id,
      title: item.title,
      filename: ensureExtension(sanitizeSegment(item.title, 80), resolved.url, isPdf ? 'pdf' : resolved.fallbackExt),
      url: resolved.url,
      originalUrl: item.url,
      isPdf,
      isLkOrDoc,
      isExternalDrive: resolved.isExternalDrive,
      topicNumber: item.topicNumber,
      moduleName: item.moduleName,
      alreadyDownloaded: Boolean(dlKeys[dedupeKey] || item.localDownloadedAt),
      alreadyIndexed: Boolean(
        idxKeys[dedupeKey] || item.extractedSource === 'pdf_canvas' || item.extractedSource === 'pdf_local',
      ),
      sourceItem: item,
    });
  }

  return targets.filter((t) => {
    if (scope === 'pdf') return t.isPdf;
    if (scope === 'lk_doc') return t.isLkOrDoc;
    return true;
  });
}

export function buildRelativeDownloadPath(
  prefix: string,
  course: Course,
  target: DownloadTarget,
): string {
  const root = sanitizeSegment(prefix || 'Peta-LMS', 32);
  const courseDir = sanitizeSegment(course.code || course.name, 48);
  const topicDir =
    target.topicNumber !== undefined
      ? `Topik-${target.topicNumber}`
      : target.moduleName
        ? sanitizeSegment(target.moduleName, 36)
        : 'Umum';
  return `${root}/${courseDir}/${topicDir}/${target.filename}`;
}

export async function downloadTargetsBatch(
  course: Course,
  targets: DownloadTarget[],
  folderPrefix: string,
  skipDownloaded: boolean,
  onProgress: (done: number, total: number, currentTitle: string) => void,
  onItemDownloaded: (target: DownloadTarget, relPath: string) => Promise<void>,
): Promise<BatchDownloadResult> {
  const result: BatchDownloadResult = {
    total: targets.length,
    downloaded: 0,
    skipped: 0,
    failed: [],
  };

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    onProgress(i + 1, targets.length, t.title);

    if (skipDownloaded && t.alreadyDownloaded) {
      result.skipped++;
      continue;
    }

    const relPath = buildRelativeDownloadPath(folderPrefix, course, t);

    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        const res = (await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_SINGLE_FILE',
          url: t.url,
          filename: relPath,
          conflictAction: skipDownloaded ? 'uniquify' : 'overwrite',
        })) as { ok: boolean; error?: string };

        if (!res?.ok) {
          throw new Error(res?.error || 'Download gagal.');
        }
      } else {
        throw new Error('Fitur download otomatis memerlukan ekstensi Chrome (bukan preview browser biasa).');
      }

      result.downloaded++;
      await onItemDownloaded(t, relPath);
      await new Promise((r) => setTimeout(r, 250));
    } catch (err) {
      result.failed.push({
        title: t.title,
        url: t.originalUrl,
        reason: err instanceof Error ? err.message : 'Gagal mengunduh file.',
      });
    }
  }

  return result;
}

export async function indexPdfsBatch(
  targets: DownloadTarget[],
  maxPages: number,
  skipIndexed: boolean,
  onProgress: (done: number, total: number, currentTitle: string) => void,
  onItemIndexed: (target: DownloadTarget, text: string, entry: AssetIndexEntry) => Promise<void>,
): Promise<BatchIndexResult> {
  const pdfTargets = targets.filter((t) => t.isPdf && t.sourceItem && !t.isExternalDrive);
  const result: BatchIndexResult = {
    total: pdfTargets.length,
    indexed: 0,
    skipped: 0,
    scannedCount: 0,
    sessionExpired: false,
    failed: [],
  };

  for (let i = 0; i < pdfTargets.length; i++) {
    const t = pdfTargets[i];
    onProgress(i + 1, pdfTargets.length, t.title);

    if (skipIndexed && t.alreadyIndexed) {
      result.skipped++;
      continue;
    }

    if (!t.sourceItem) {
      result.skipped++;
      continue;
    }

    try {
      const extracted = await extractTextFromCanvasPdfUrl(t.url, maxPages);
      if (extracted.isScanned) {
        result.scannedCount++;
        await onItemIndexed(t, '', {
          at: new Date().toISOString(),
          pages: extracted.extractedPages,
          status: 'no_text_scan',
        });
        result.failed.push({
          title: t.title,
          url: t.originalUrl,
          reason: `PDF hasil scan gambar (${extracted.extractedPages} hal., teks tidak terbaca). Buka manual atau gunakan OCR.`,
        });
      } else {
        await onItemIndexed(t, extracted.text, {
          at: new Date().toISOString(),
          pages: extracted.extractedPages,
          status: 'ok',
        });
        result.indexed++;
      }
      await new Promise((r) => setTimeout(r, 200));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca PDF.';
      if (/login|HTTP 401|HTTP 403/i.test(msg)) {
        result.sessionExpired = true;
      }
      result.failed.push({
        title: t.title,
        url: t.originalUrl,
        reason: msg,
      });
      if (result.sessionExpired) break;
    }
  }

  return result;
}
