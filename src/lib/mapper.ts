import type {
  EmbeddedLink,
  ItemRelation,
  LmsItem,
  LmsItemKind,
  MerdekaStage,
  RelationType,
  TaskCategory,
  WorkGuide,
} from '../types';

export function detectMerdekaStage(text: string): MerdekaStage {
  const s = text.toLowerCase();
  if (s.includes('mulai dari diri')) return 'Mulai dari Diri';
  if (s.includes('eksplorasi konsep')) return 'Eksplorasi Konsep';
  if (s.includes('ruang kolaborasi')) return 'Ruang Kolaborasi';
  if (s.includes('demonstrasi kontekstual')) return 'Demonstrasi Kontekstual';
  if (s.includes('elaborasi pemahaman')) return 'Elaborasi Pemahaman';
  if (s.includes('koneksi antar materi')) return 'Koneksi Antar Materi';
  if (s.includes('aksi nyata')) return 'Aksi Nyata';
  if (/(uts|uas|ujian|evaluasi|post[- ]?test|pre[- ]?test|sumatif|formatif|tes akhir)/.test(s)) {
    return 'Evaluasi / Ujian';
  }
  return 'Pengantar / Umum';
}

export const MERDEKA_ORDER: Record<MerdekaStage, number> = {
  'Pengantar / Umum': 0,
  'Mulai dari Diri': 1,
  'Eksplorasi Konsep': 2,
  'Ruang Kolaborasi': 3,
  'Demonstrasi Kontekstual': 4,
  'Elaborasi Pemahaman': 5,
  'Koneksi Antar Materi': 6,
  'Aksi Nyata': 7,
  'Evaluasi / Ujian': 8,
};

export function detectTopicNumber(...texts: Array<string | undefined>): number | undefined {
  for (const raw of texts) {
    if (!raw) continue;
    const match = raw.match(/(?:topik|modul|pertemuan|bab|unit|tahap|siklus|sesi|pekan|minggu|t)\s*\.?\s*(\d{1,2})\b/i);
    if (match) return parseInt(match[1], 10);
    // PPG Ruang GTK letter numbering like "1.A. Pembelajaran Berpusat pada Murid" or "2.B ..."
    const dotMatch = raw.match(/^\s*(\d{1,2})\s*\.\s*[A-Za-z]\b/);
    if (dotMatch) return parseInt(dotMatch[1], 10);
    // PPL / decimal section numbering like "1.1. Pengantar Tahap Orientasi" or "3.2. Unggah Lembar Kerja"
    const subMatch = raw.match(/^\s*(\d{1,2})\s*\.\s*\d{1,2}(?:\.\d{1,2})?\s*\.?\s+[A-Za-z]/);
    if (subMatch) return parseInt(subMatch[1], 10);
  }
  return undefined;
}

export function extractSectionPrefix(text?: string): { major: number; raw: string } | undefined {
  if (!text) return undefined;
  const sub = text.match(/^\s*(\d{1,2})\.(\d{1,2}(?:\.\d{1,2})?)\s*\.?\s+[A-Za-z]/);
  if (sub) return { major: parseInt(sub[1], 10), raw: `${sub[1]}.${sub[2]}` };
  const letter = text.match(/^\s*(\d{1,2})\.([A-Za-z])\s*\.?\s+[A-Za-z]/);
  if (letter) return { major: parseInt(letter[1], 10), raw: `${letter[1]}.${letter[2].toUpperCase()}` };
  return undefined;
}

export function detectCategory(title: string, kind: LmsItemKind, fileName?: string): TaskCategory {
  const s = `${title} ${fileName || ''}`.toLowerCase();
  if (kind === 'quiz' || /(kuis|quiz|pre[- ]?test|post[- ]?test|uts|uas|tes\s)/.test(s)) {
    return 'kuis';
  }
  if (kind === 'discussion' || /(diskusi|forum|tanggapan|kolaborasi.*forum)/.test(s)) {
    return 'diskusi';
  }
  if (/\b(lk|lembar kerja|lkm|lkpd)\b/.test(s) && (kind === 'assignment' || /unggah|submit|upload|kumpul|jawaban/.test(s))) {
    return 'lk';
  }
  if (/(studi kasus|case study|kasus\s*\d)/.test(s)) {
    return 'studi_kasus';
  }
  if (/(aksi nyata)/.test(s) && kind === 'assignment') {
    return 'aksi_nyata';
  }
  if (/(refleksi|jurnal refleksi)/.test(s) && kind === 'assignment') {
    return 'refleksi';
  }
  if (kind === 'assignment') {
    return 'tugas';
  }
  if (kind === 'file' || /\.pdf$/i.test(fileName || title)) {
    return 'materi_pdf';
  }
  if (kind === 'external_url' || /(youtube|video|vimeo|rekaman|webinar)/.test(s)) {
    return 'materi_video';
  }
  return 'materi_bacaan';
}

export function extractNumberToken(text: string, prefixPattern: RegExp): string[] {
  const results = new Set<string>();
  const global = new RegExp(prefixPattern.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = global.exec(text)) !== null) {
    if (match[1]) {
      results.add(match[1].replace(/\s+/g, '').replace(/^\./, ''));
    }
  }
  return Array.from(results);
}

function decodeHtmlEntitiesInUrl(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&');
}

export function extractLinksFromHtml(
  html: string | undefined,
  baseUrl: string,
  parentTitle?: string,
): EmbeddedLink[] {
  if (!html) return [];
  const links: EmbeddedLink[] = [];
  const seen = new Set<string>();
  const regex = /<a\b([^>]*?)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(html)) !== null) {
    const attrs = `${match[1]} ${match[3]}`;
    const rawHref = decodeHtmlEntitiesInUrl(match[2].trim());
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) {
      continue;
    }
    let resolved = rawHref;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      // keep rawHref
    }
    if (seen.has(resolved)) continue;
    seen.add(resolved);

    const titleAttr = attrs.match(/title=["']([^"']+)["']/i)?.[1] || '';
    const apiEndpoint = attrs.match(/data-api-endpoint=["']([^"']+)["']/i)?.[1] || '';
    const innerText = match[4].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const label =
      innerText ||
      titleAttr.trim() ||
      parentTitle ||
      resolved;
    const lower = `${resolved} ${label} ${titleAttr} ${apiEndpoint}`.toLowerCase();

    let kind: EmbeddedLink['kind'] = 'external';
    let canvasFileId: string | undefined;

    const fileIdMatch =
      resolved.match(/\/files\/(\d+)/i) ||
      apiEndpoint.match(/\/files\/(\d+)/i);
    if (fileIdMatch || /instructure_file_link|instructure_scribd_file/i.test(attrs)) {
      kind = 'canvas_file';
      canvasFileId = fileIdMatch?.[1];
    } else if (/\/pages\/[^/?#]+/i.test(resolved)) {
      kind = 'canvas_page';
    } else if (/\.pdf($|\?)/i.test(lower)) {
      kind = 'pdf';
    } else if (/\.(docx?|pptx?|xlsx?)($|\?)/i.test(lower)) {
      kind = 'doc';
    } else if (/(drive\.google\.com|docs\.google\.com)/.test(lower)) {
      kind = 'drive';
    } else if (/(youtube\.com|youtu\.be|vimeo\.com|video)/.test(lower)) {
      kind = 'video';
    } else if (/\/download\b|inst-fs|pdfview/i.test(lower)) {
      kind = 'pdf';
    }

    links.push({ label, url: resolved, kind, canvasFileId });
  }

  // Capture inline PDF/Drive/Video embeds (<iframe src/data-src>, <embed>, <object data>)
  const embedRegex = /<(?:iframe|embed|object)\b[^>]*?(?:data-src|src|data)=["']([^"']+)["'][^>]*>/gi;
  let embedIdx = 0;
  while ((match = embedRegex.exec(html)) !== null) {
    const tag = match[0];
    let src = decodeHtmlEntitiesInUrl(match[1].trim());
    if (!src || src === 'about:blank' || src.startsWith('javascript:')) continue;
    try {
      src = new URL(src, baseUrl).toString();
    } catch {
      // keep raw
    }
    if (seen.has(src)) continue;
    seen.add(src);
    embedIdx++;
    const tagTitle = tag.match(/title=["']([^"']+)["']/i)?.[1]?.trim();
    const baseLabel = tagTitle || parentTitle || `Lampiran ${embedIdx}`;
    const fileIdMatch = src.match(/\/files\/(\d+)/i);
    if (fileIdMatch) {
      links.push({
        label: baseLabel.replace(/\s+/g, ' ').trim(),
        url: src,
        kind: 'canvas_file',
        canvasFileId: fileIdMatch[1],
      });
      continue;
    }
    const isDrive = /drive\.google|docs\.google/i.test(src);
    const isVideo = /(youtube|youtu\.be|vimeo|panopto)/i.test(src);
    const isPdf = /\.pdf($|\?)|\/preview\b|\/download\b|inst-fs|viewer|docview|pdfjs|verifier=/i.test(src);
    links.push({
      label: isVideo ? tagTitle || 'Video Tersemat' : isDrive ? tagTitle || `${baseLabel} (Drive)` : isPdf ? baseLabel : tagTitle || 'Embed Materi',
      url: src,
      kind: isVideo ? 'video' : isDrive ? 'drive' : isPdf ? 'pdf' : 'external',
    });
  }

  return links;
}

export function htmlToPlainText(html: string | undefined): string {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function makeKeywords(text: string): Set<string> {
  const stopWords = new Set([
    'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'adalah', 'ini', 'itu',
    'atau', 'juga', 'akan', 'dalam', 'bisa', 'dapat', 'anda', 'kita', 'saya', 'para',
    'sebagai', 'oleh', 'tentang', 'secara', 'harus', 'lebih', 'sudah', 'belum', 'tugas',
    'topik', 'modul', 'lembar', 'kerja', 'bahan', 'materi', 'bacaan', 'silakan', 'lampiran',
    'unggah', 'upload', 'kirim', 'download', 'unduh', 'pdf', 'docx', 'file',
  ]);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  return new Set(tokens);
}

function keywordOverlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let hits = 0;
  for (const w of a) {
    if (b.has(w)) hits++;
  }
  return hits / Math.min(a.size, b.size);
}

function normalizeUrlKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`.replace(/\/$/, '').toLowerCase();
  } catch {
    return url.split('?')[0].replace(/\/$/, '').toLowerCase();
  }
}

/**
 * Computes Layer 1 (explicit links + module sequence) and Layer 2 (PPG / MERDEKA / LK / Studi Kasus rule matching)
 * dependency relations for a course.
 */
export function buildAutoRelations(courseId: string, courseItems: LmsItem[]): ItemRelation[] {
  const relations = new Map<string, ItemRelation>();
  const addOrUpgrade = (rel: ItemRelation) => {
    if (rel.sourceId === rel.targetId) return;
    const prev = relations.get(rel.id);
    if (!prev || rel.confidence > prev.confidence) {
      relations.set(rel.id, rel);
    }
  };

  const urlIndex = new Map<string, LmsItem>();
  const fileIdIndex = new Map<string, LmsItem>();
  const keywordIndex = new Map<string, Set<string>>();

  for (const item of courseItems) {
    if (item.kind === 'subheader') continue;
    urlIndex.set(normalizeUrlKey(item.url), item);
    if (item.kind === 'file' && item.canvasId) {
      fileIdIndex.set(item.canvasId, item);
    }
    keywordIndex.set(item.id, makeKeywords(`${item.title} ${item.fileName || ''} ${(item.plainText || '').slice(0, 600)}`));
  }

  const tasks = courseItems.filter((i) => i.isTask && i.kind !== 'subheader');
  const sources = courseItems.filter((i) => i.kind !== 'subheader');

  // --- LAYER 1A: Explicit links & text mentions inside task description ---
  for (const task of tasks) {
    const taskBody = `${task.title} ${task.plainText || ''}`.toLowerCase();

    for (const link of task.embeddedLinks || []) {
      const targetByFileId = link.canvasFileId ? fileIdIndex.get(link.canvasFileId) : undefined;
      const targetByUrl = urlIndex.get(normalizeUrlKey(link.url));
      const matched = targetByFileId || targetByUrl;
      if (matched && matched.id !== task.id) {
        const isTemplate = /template|format|contoh\s*lk/i.test(`${matched.title} ${link.label}`);
        const isCase = /studi kasus|kasus/i.test(`${matched.title} ${link.label}`);
        const type: RelationType = isTemplate ? 'template' : isCase ? 'studi_kasus' : 'wajib';
        addOrUpgrade({
          id: `${courseId}:${matched.id}->${task.id}`,
          courseId,
          sourceId: matched.id,
          targetId: task.id,
          type,
          origin: 'explicit_link',
          confidence: 0.98,
          reason: `Ditautkan langsung di instruksi "${task.title}" (${link.label}).`,
        });
      }
    }

    // Explicit mention of file/material title or LK/PDF/Kasus code
    const taskLkNums = extractNumberToken(task.title, /(?:lk|lembar kerja|lkpd)\s*(?:studi\s*kasus\s*)?\.?\s*(\d+(?:\.\d+)*)/);
    const taskCaseNums = extractNumberToken(task.title, /(?:studi\s*kasus|kasus)\s*\.?\s*(\d+(?:\.\d+)*)/);
    const taskTopicNums = extractNumberToken(`${task.title} ${task.moduleName || ''}`, /(?:topik|modul)\s*\.?\s*(\d+)/);

    for (const src of sources) {
      if (src.id === task.id) continue;

      const srcTitleLower = src.title.toLowerCase();
      const srcFileLower = (src.fileName || '').toLowerCase();

      // Mentioned by filename/title inside task instructions
      if (src.fileName && srcFileLower.length > 5 && taskBody.includes(srcFileLower)) {
        addOrUpgrade({
          id: `${courseId}:${src.id}->${task.id}`,
          courseId,
          sourceId: src.id,
          targetId: task.id,
          type: /template|format/i.test(srcTitleLower) ? 'template' : 'wajib',
          origin: 'explicit_link',
          confidence: 0.95,
          reason: `Nama file "${src.fileName}" disebut langsung di dalam instruksi tugas.`,
        });
        continue;
      }

      // Only pair materials -> tasks, OR earlier MERDEKA task -> later task
      if (!src.isTask) {
        const srcLkNums = extractNumberToken(`${src.title} ${src.fileName || ''}`, /(?:lk|lembar kerja|lkpd)\s*(?:studi\s*kasus\s*)?\.?\s*(\d+(?:\.\d+)*)/);
        const srcPdfNums = extractNumberToken(`${src.title} ${src.fileName || ''}`, /(?:pdf|bacaan|bahan|materi|ppt|slide|modul)\s*\.?\s*(\d+(?:\.\d+)*)/);
        const srcCaseNums = extractNumberToken(`${src.title} ${src.fileName || ''}`, /(?:studi\s*kasus|kasus)\s*\.?\s*(\d+(?:\.\d+)*)/);

        // Rule: Studi Kasus X -> LK Studi Kasus X / Tugas Studi Kasus X
        const sharedCase = taskCaseNums.find((n) => srcCaseNums.includes(n));
        if (sharedCase) {
          addOrUpgrade({
            id: `${courseId}:${src.id}->${task.id}`,
            courseId,
            sourceId: src.id,
            targetId: task.id,
            type: 'studi_kasus',
            origin: 'rule_match',
            confidence: 0.94,
            reason: `Pasangan Studi Kasus ${sharedCase}: materi "${src.title}" digunakan untuk menjawab "${task.title}".`,
          });
          continue;
        }

        // Rule: Template / File LK X -> LK X
        const sharedLk = taskLkNums.find((n) => srcLkNums.includes(n));
        if (sharedLk) {
          const isTpl = /template|format|form|kosong|unduh/i.test(srcTitleLower);
          addOrUpgrade({
            id: `${courseId}:${src.id}->${task.id}`,
            courseId,
            sourceId: src.id,
            targetId: task.id,
            type: isTpl ? 'template' : 'wajib',
            origin: 'rule_match',
            confidence: 0.93,
            reason: `Pasangan kode LK ${sharedLk}: ${isTpl ? 'template/lembar kerja' : 'materi'} untuk "${task.title}".`,
          });
          continue;
        }

        // Rule: PDF X -> LK X (matching number when both in same topic or same course)
        const srcTopic = src.topicNumber ?? detectTopicNumber(src.moduleName, src.title);
        const taskTopic = task.topicNumber ?? detectTopicNumber(task.moduleName, task.title);
        const sameTopic =
          (srcTopic !== undefined && srcTopic === taskTopic) ||
          (src.moduleId && src.moduleId === task.moduleId);
        const sharedPdfLk = taskLkNums.find((n) => srcPdfNums.includes(n));
        if (sharedPdfLk && sameTopic) {
          addOrUpgrade({
            id: `${courseId}:${src.id}->${task.id}`,
            courseId,
            sourceId: src.id,
            targetId: task.id,
            type: 'wajib',
            origin: 'rule_match',
            confidence: 0.88,
            reason: `Nomor materi (${sharedPdfLk}) selaras dengan LK ${sharedPdfLk} dalam topik yang sama.`,
          });
          continue;
        }

        // Rule: Same Topic & MERDEKA Eksplorasi Konsep -> task in same Topic
        const srcStage = src.merdekaStage || 'Pengantar / Umum';
        const taskStage = task.merdekaStage || 'Pengantar / Umum';
        if (sameTopic && MERDEKA_ORDER[srcStage] <= MERDEKA_ORDER[taskStage] && MERDEKA_ORDER[srcStage] > 0) {
          const overlap = keywordOverlap(keywordIndex.get(src.id) || new Set(), keywordIndex.get(task.id) || new Set());
          const isCore = src.category === 'materi_pdf' || srcStage === 'Eksplorasi Konsep';
          if (overlap >= 0.25 || isCore) {
            addOrUpgrade({
              id: `${courseId}:${src.id}->${task.id}`,
              courseId,
              sourceId: src.id,
              targetId: task.id,
              type: overlap >= 0.35 || /wajib|pdf/i.test(src.title) ? 'wajib' : 'referensi',
              origin: 'rule_match',
              confidence: overlap >= 0.35 ? 0.82 : 0.72,
              reason: `Satu topik (${task.topicNumber ? `Topik ${task.topicNumber}` : task.moduleName || 'modul ini'}): materi "${srcStage}" menjadi acuan tahap "${taskStage}".`,
            });
          }
        } else if (!sameTopic && taskTopicNums.length > 0 && srcTopic !== undefined) {
          if (taskTopicNums.includes(String(srcTopic)) && src.category === 'materi_pdf') {
            addOrUpgrade({
              id: `${courseId}:${src.id}->${task.id}`,
              courseId,
              sourceId: src.id,
              targetId: task.id,
              type: 'referensi',
              origin: 'rule_match',
              confidence: 0.68,
              reason: `Membahas Topik ${srcTopic} yang dirujuk pada judul tugas.`,
            });
          }
        }
      } else {
        // Task -> Task progression within the same topic (MERDEKA chain)
        const srcTopic = src.topicNumber ?? detectTopicNumber(src.moduleName, src.title);
        const taskTopic = task.topicNumber ?? detectTopicNumber(task.moduleName, task.title);
        const sameTopic =
          (srcTopic !== undefined && srcTopic === taskTopic) ||
          (src.moduleId && src.moduleId === task.moduleId);
        if (sameTopic) {
          const sOrd = MERDEKA_ORDER[src.merdekaStage || 'Pengantar / Umum'];
          const tOrd = MERDEKA_ORDER[task.merdekaStage || 'Pengantar / Umum'];
          // Only link immediate logical step (e.g., LK/Ruang Kolaborasi -> Demonstrasi/Diskusi -> Koneksi -> Aksi Nyata)
          if (sOrd >= 2 && tOrd > sOrd && tOrd - sOrd <= 2) {
            addOrUpgrade({
              id: `${courseId}:${src.id}->${task.id}`,
              courseId,
              sourceId: src.id,
              targetId: task.id,
              type: 'lanjutan',
              origin: 'rule_match',
              confidence: 0.66,
              reason: `Alur MERDEKA: hasil "${src.merdekaStage}" menjadi bahan untuk "${task.merdekaStage}".`,
            });
          }
        }
      }
    }
  }

  // --- LAYER 1B: Module position sequence (material right before task in same module) ---
  const byModule = new Map<string, LmsItem[]>();
  for (const item of courseItems) {
    if (!item.moduleId || item.kind === 'subheader') continue;
    const list = byModule.get(item.moduleId) || [];
    list.push(item);
    byModule.set(item.moduleId, list);
  }
  for (const [, modItems] of byModule) {
    const sorted = [...modItems].sort((a, b) => (a.itemPosition || 0) - (b.itemPosition || 0));
    let recentMaterials: LmsItem[] = [];
    for (const item of sorted) {
      if (!item.isTask) {
        recentMaterials.push(item);
        if (recentMaterials.length > 3) recentMaterials.shift();
      } else {
        const taskSec = extractSectionPrefix(item.title);
        for (const mat of recentMaterials) {
          const matSec = extractSectionPrefix(mat.title);
          const sameMajorSection = Boolean(taskSec && matSec && taskSec.major === matSec.major);
          if (sameMajorSection && taskSec && matSec) {
            addOrUpgrade({
              id: `${courseId}:${mat.id}->${item.id}`,
              courseId,
              sourceId: mat.id,
              targetId: item.id,
              type: mat.category === 'studi_kasus' ? 'studi_kasus' : 'wajib',
              origin: 'rule_match',
              confidence: 0.80,
              reason: `Pasangan sub-bab/tahap (${matSec.raw} → ${taskSec.raw}) pada modul "${item.moduleName || 'Modul'}".`,
            });
          } else {
            addOrUpgrade({
              id: `${courseId}:${mat.id}->${item.id}`,
              courseId,
              sourceId: mat.id,
              targetId: item.id,
              type: mat.category === 'studi_kasus' ? 'studi_kasus' : 'referensi',
              origin: 'module_sequence',
              confidence: 0.62,
              reason: `Urutan modul "${item.moduleName || 'Modul'}": materi ini muncul tepat sebelum "${item.title}".`,
            });
          }
        }
      }
    }
  }

  return Array.from(relations.values());
}

/**
 * Generates an instant non-AI work guide so every task is actionable right away.
 */
export function buildRuleBasedWorkGuide(item: LmsItem, linkedMaterials: Array<{ item: LmsItem; relation: ItemRelation }>): WorkGuide {
  const formatMap: Record<string, string> = {
    online_upload: 'Upload Dokumen (PDF / DOCX)',
    online_text_entry: 'Isi Teks Langsung di Editor LMS',
    online_url: 'Kirim Tautan (Google Drive / Canva / Docs)',
    online_quiz: 'Kuis Online di LMS',
    discussion_topic: 'Balasan di Forum Diskusi Canvas',
  };
  const outputFormat =
    item.submissionTypes && item.submissionTypes.length > 0
      ? item.submissionTypes.map((t) => formatMap[t] || t).join(' / ')
      : item.kind === 'discussion'
        ? 'Balasan di Forum Diskusi + tanggapan ke rekan sejawat'
        : item.kind === 'quiz'
          ? 'Pengerjaan Kuis / Tes di LMS'
          : 'Lihat instruksi di halaman tugas LMS';

  const requiredMats = linkedMaterials.filter((m) => m.relation.type !== 'lanjutan');
  const steps: WorkGuide['steps'] = [];

  if (requiredMats.length > 0) {
    steps.push({
      id: 'read-materials',
      title: `Pelajari ${requiredMats.length} materi/sumber yang terhubung`,
      detail: `Buka dan catat poin penting dari: ${requiredMats.map((m) => m.item.title).join(', ')}.`,
      sourceRef: requiredMats[0].item.title,
    });
  } else {
    steps.push({
      id: 'read-instruction',
      title: 'Baca instruksi lengkap di halaman LMS',
      detail: 'Pastikan seluruh pertanyaan pemantik, batas kata, dan format pengumpulan sudah jelas.',
    });
  }

  steps.push({
    id: 'outline',
    title: item.category === 'studi_kasus'
      ? 'Identifikasi masalah, teori, dan solusi kasus'
      : item.category === 'lk'
        ? 'Siapkan kerangka tabel/poin sesuai template LK'
        : item.category === 'diskusi'
          ? 'Susun argumen utama & kaitkan dengan pengalaman kelas'
          : 'Susun kerangka jawaban sesuai seluruh poin tugas',
    detail: 'Gunakan tab Draf di kanan untuk membuat poin-poin jawaban atau klik "Buat Draf AI" (dengan Gemini API key).',
  });

  if (item.rubric && item.rubric.length > 0) {
    steps.push({
      id: 'check-rubric',
      title: `Periksa ${item.rubric.length} kriteria rubrik penilaian`,
      detail: `Pastikan semua aspek penilaian tercakup: ${item.rubric.map((r) => r.description).join('; ')}.`,
    });
  }

  steps.push({
    id: 'draft-review',
    title: 'Lengkapi draf dengan konteks kelas Anda sendiri',
    detail: 'Sesuaikan contoh pembelajaran, karakteristik peserta didik, dan refleksi pribadi agar otentik.',
  });

  steps.push({
    id: 'submit',
    title: `Finalisasi & kirim (${outputFormat})`,
    detail: item.kind === 'discussion'
      ? 'Gunakan tombol "Sisipkan ke Editor LMS", periksa ulang, lalu klik Reply secara manual.'
      : 'Export draf ke Markdown/DOC atau sisipkan ke editor Canvas, periksa ulang, lalu Submit secara manual.',
  });

  return {
    itemId: item.id,
    summary:
      item.plainText && item.plainText.length > 30
        ? item.plainText.slice(0, 220).replace(/\s+\S*$/, '') + (item.plainText.length > 220 ? '…' : '')
        : `Tugas kategori "${item.category.replace('_', ' ')}" pada tahap ${item.merdekaStage || 'pembelajaran'}.`,
    outputFormat,
    estimatedMinutes:
      item.category === 'aksi_nyata' ? 90 : item.category === 'studi_kasus' ? 60 : item.category === 'lk' ? 45 : item.category === 'kuis' ? 30 : 25,
    steps,
    materialUsage: requiredMats.map((m) => ({
      materialTitle: m.item.title,
      materialId: m.item.id,
      howToUse: m.relation.reason,
    })),
    rubricTips:
      item.rubric && item.rubric.length > 0
        ? item.rubric.map((r) => `${r.description} (${r.points} poin)${r.longDescription ? `: ${r.longDescription}` : ''}`)
        : ['Sertakan rujukan konsep dari PDF/modul terkait.', 'Hubungkan jawaban dengan konteks nyata peserta didik di kelas.'],
    keyQuestions: [
      'Konsep utama apa dari materi yang paling relevan dengan tugas ini?',
      'Bagaimana penerapannya pada situasi nyata peserta didik Informatika?',
      'Apa bukti atau langkah konkret yang bisa ditulis agar jawaban kuat?',
    ],
    generatedBy: 'rule_based',
    updatedAt: new Date().toISOString(),
  };
}
