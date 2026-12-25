import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  FolderDown,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import type { AppSettings, Course, ItemRelation, LmsItem } from '../../types';
import { askVaultWithAI } from '../../lib/gemini';
import { extractTextFromCanvasPdfUrl, extractTextFromPdfFile } from '../../lib/pdfReader';
import {
  getItemById,
  loadAssetTracking,
  saveAssetTracking,
  type AssetTrackingState,
} from '../../db/store';
import {
  buildRelativeDownloadPath,
  collectDownloadTargets,
  downloadTargetsBatch,
  indexPdfsBatch,
  type DownloadScope,
} from '../../lib/downloader';
import { CATEGORY_LABEL, CATEGORY_STYLE, safeHttpUrl } from './uiHelpers';

interface VaultViewProps {
  course: Course;
  items: LmsItem[];
  relations: ItemRelation[];
  settings: AppSettings;
  syncing?: boolean;
  onSyncNow?: () => Promise<void>;
  onOpenSettings?: () => void;
  onSaveItem: (item: LmsItem) => Promise<void>;
}

function renderHighlightedSnippet(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={idx} className="bg-amber-200 text-slate-900 rounded px-0.5">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

export function VaultView({ course, items, relations, settings, syncing, onSyncNow, onOpenSettings, onSaveItem }: VaultViewProps) {
  const [search, setSearch] = useState('');
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [busyAi, setBusyAi] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [dlScope, setDlScope] = useState<DownloadScope>('all');
  const [dlTopic, setDlTopic] = useState<string>('all');
  const [skipExisting, setSkipExisting] = useState(true);
  const [tracking, setTracking] = useState<AssetTrackingState>({ downloadedKeys: {}, indexedKeys: {} });
  const [batchProgress, setBatchProgress] = useState<{
    mode: 'download' | 'index';
    done: number;
    total: number;
    label: string;
  } | null>(null);
  const [batchFailures, setBatchFailures] = useState<Array<{ title: string; url: string; reason: string }>>([]);

  useEffect(() => {
    loadAssetTracking().then(setTracking);
  }, [course.id]);

  const materials = useMemo(() => items.filter((i) => !i.isTask && i.kind !== 'subheader'), [items]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const topics = useMemo(() => {
    const s = new Set<string>();
    items.forEach((i) => {
      if (i.topicNumber !== undefined) s.add(`Topik ${i.topicNumber}`);
    });
    return Array.from(s).sort();
  }, [items]);
  const downloadTargets = useMemo(
    () => collectDownloadTargets(items, dlScope, dlTopic, tracking),
    [items, dlScope, dlTopic, tracking],
  );
  const pdfTargetCount = useMemo(
    () => downloadTargets.filter((t) => t.isPdf && t.sourceItem && !t.isExternalDrive).length,
    [downloadTargets],
  );

  const filtered = useMemo(() => {
    if (!search.trim()) return materials;
    const q = search.toLowerCase();
    return materials.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        (m.fileName || '').toLowerCase().includes(q) ||
        (m.plainText || '').toLowerCase().includes(q),
    );
  }, [materials, search]);

  const handleExtractFromCanvas = async (mat: LmsItem) => {
    setBusyId(mat.id);
    setNotice(null);
    try {
      const res = await extractTextFromCanvasPdfUrl(mat.url, settings.maxPdfPagesToExtract);
      if (res.isScanned) {
        setNotice({
          ok: false,
          text: `"${mat.title}" kemungkinan PDF hasil scan gambar (${res.extractedPages}/${res.pageCount} hal., teks tidak terbaca).`,
        });
        return;
      }
      await onSaveItem({
        ...mat,
        plainText: res.text,
        extractedSource: 'pdf_canvas',
        extractedPages: res.extractedPages,
        updatedAt: new Date().toISOString(),
      });
      setNotice({ ok: true, text: `Berhasil mengekstrak ${res.extractedPages}/${res.pageCount} halaman dari "${mat.title}".` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Gagal membaca PDF.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAttachPdfToItem = async (mat: LmsItem, file: File) => {
    setBusyId(mat.id);
    setNotice(null);
    try {
      const res = await extractTextFromPdfFile(file, settings.maxPdfPagesToExtract);
      await onSaveItem({
        ...mat,
        fileName: mat.fileName || file.name,
        plainText: res.text,
        extractedSource: 'pdf_local',
        extractedPages: res.extractedPages,
        updatedAt: new Date().toISOString(),
      });
      setNotice({ ok: true, text: `File "${file.name}" terindeks ke "${mat.title}" (${res.extractedPages} halaman).` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Gagal membaca file PDF.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAddStandalonePdf = async (file: File) => {
    setBusyId('new');
    setNotice(null);
    try {
      const res = await extractTextFromPdfFile(file, settings.maxPdfPagesToExtract);
      const now = new Date().toISOString();
      const newItem: LmsItem = {
        id: `${course.id}:file:local-${Date.now()}`,
        courseId: course.id,
        kind: 'file',
        category: /studi\s*kasus|kasus/i.test(file.name) ? 'studi_kasus' : 'materi_pdf',
        isTask: false,
        title: file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
        fileName: file.name,
        url: '',
        plainText: res.text,
        extractedSource: 'pdf_local',
        extractedPages: res.extractedPages,
        status: 'not_started',
        embeddedLinks: [],
        userNotes: '',
        draftContent: '',
        checklistDone: {},
        createdAt: now,
        updatedAt: now,
      };
      await onSaveItem(newItem);
      setNotice({ ok: true, text: `PDF lokal "${file.name}" ditambahkan (${res.extractedPages}/${res.pageCount} halaman).` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Gagal menambah PDF lokal.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAskAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiQuestion.trim()) return;
    setBusyAi(true);
    setAiAnswer(null);
    try {
      const answer = await askVaultWithAI(settings, aiQuestion, materials);
      setAiAnswer(answer);
    } catch (err) {
      setAiAnswer(`Gagal: ${err instanceof Error ? err.message : 'Error tidak diketahui.'}`);
    } finally {
      setBusyAi(false);
    }
  };

  const handleBatchDownload = async () => {
    if (course.source === 'demo') {
      setNotice({
        ok: false,
        text: 'Anda sedang membuka Data Demo (link file demo tidak benar-benar ada di server LMS). Login ke LMS lalu klik "Tarik Data Ulang (Sync LMS)" terlebih dahulu.',
      });
      return;
    }
    if (downloadTargets.length === 0) {
      setNotice({
        ok: false,
        text: 'Belum ada file materi/LK yang terdeteksi di kursus ini. Klik "Tarik Data Ulang (Sync LMS)" agar tautan file terbaru dari Canvas diambil.',
      });
      return;
    }
    setBatchFailures([]);
    setNotice(null);
    setBatchProgress({ mode: 'download', done: 0, total: downloadTargets.length, label: 'Menyiapkan antrean unduhan...' });
    try {
      const nextTracking: AssetTrackingState = {
        downloadedKeys: { ...tracking.downloadedKeys },
        indexedKeys: { ...tracking.indexedKeys },
      };
      const res = await downloadTargetsBatch(
        course,
        downloadTargets,
        settings.downloadFolderPrefix || 'Peta-LMS',
        skipExisting,
        (done, total, currentTitle) => {
          setBatchProgress({ mode: 'download', done, total, label: currentTitle });
        },
        async (target, relPath) => {
          nextTracking.downloadedKeys[target.key] = relPath;
          await saveAssetTracking(nextTracking);
          setTracking({ ...nextTracking });
          if (target.itemId && target.sourceItem?.kind === 'file') {
            const latest = (await getItemById(target.itemId)) || itemById.get(target.itemId);
            if (!latest) return;
            await onSaveItem({
              ...latest,
              localDownloadedAt: new Date().toISOString(),
              localDownloadPath: relPath,
              updatedAt: new Date().toISOString(),
            });
          }
        },
      );
      setBatchFailures(res.failed);
      setNotice({
        ok: res.failed.length === 0,
        text: `Download selesai: ${res.downloaded} diunduh, ${res.skipped} dilewati, ${res.failed.length} gagal. Cek folder Downloads/${settings.downloadFolderPrefix || 'Peta-LMS'}/.`,
      });
    } finally {
      setBatchProgress(null);
    }
  };

  const handleBatchIndex = async () => {
    if (course.source === 'demo') {
      setNotice({
        ok: false,
        text: 'Anda sedang membuka Data Demo. Silakan klik "Tarik Data Ulang (Sync LMS)" dari sesi LMS asli untuk mengindeks PDF.',
      });
      return;
    }
    if (pdfTargetCount === 0) {
      setNotice({
        ok: false,
        text: 'Tidak ada PDF Canvas yang dapat diindeks otomatis pada filter ini. Coba klik "Tarik Data Ulang (Sync LMS)" atau gunakan tombol "Tambah PDF Lokal".',
      });
      return;
    }
    setBatchFailures([]);
    setNotice(null);
    setBatchProgress({ mode: 'index', done: 0, total: pdfTargetCount, label: 'Membaca PDF di latar belakang...' });
    try {
      const nextTracking: AssetTrackingState = {
        downloadedKeys: { ...tracking.downloadedKeys },
        indexedKeys: { ...tracking.indexedKeys },
      };
      const res = await indexPdfsBatch(
        downloadTargets,
        settings.maxPdfPagesToExtract,
        skipExisting,
        (done, total, currentTitle) => {
          setBatchProgress({ mode: 'index', done, total, label: currentTitle });
        },
        async (target, text, entry) => {
          nextTracking.indexedKeys[target.key] = entry;
          await saveAssetTracking(nextTracking);
          setTracking({ ...nextTracking });
          if (entry.status !== 'ok' || !target.sourceItem) return;

          // Read latest item from IndexedDB so multiple PDFs on the same page append cleanly without overwriting!
          const latest = (await getItemById(target.sourceItem.id)) || target.sourceItem;
          const marker = `[Lampiran PDF: ${target.title}]`;
          const nextText =
            latest.kind === 'file'
              ? text
              : latest.plainText?.includes(marker)
                ? latest.plainText
                : `${latest.plainText ? latest.plainText + '\n\n---\n' : ''}${marker}\n${text}`;
          await onSaveItem({
            ...latest,
            plainText: nextText,
            extractedSource: 'pdf_canvas',
            extractedPages: entry.pages,
            updatedAt: new Date().toISOString(),
          });
        },
      );
      setBatchFailures(res.failed);
      const scanNote = res.scannedCount > 0 ? ` (${res.scannedCount} hasil scan gambar)` : '';
      setNotice({
        ok: !res.sessionExpired && res.failed.length === 0,
        text: res.sessionExpired
          ? 'Sesi login LMS telah berakhir. Silakan login ulang di Chrome lalu ulangi indeks PDF.'
          : `Indeks PDF selesai: ${res.indexed} terindeks, ${res.skipped} dilewati, ${res.failed.length} gagal${scanNote}.`,
      });
    } finally {
      setBatchProgress(null);
    }
  };

  const handleResetDownloadHistory = async () => {
    const courseTargets = collectDownloadTargets(items, 'all', 'all', tracking);
    const nextTracking: AssetTrackingState = {
      downloadedKeys: { ...tracking.downloadedKeys },
      indexedKeys: { ...tracking.indexedKeys },
    };
    for (const t of courseTargets) {
      delete nextTracking.downloadedKeys[t.key];
    }
    await saveAssetTracking(nextTracking);
    setTracking(nextTracking);
    setNotice({
      ok: true,
      text: 'Riwayat unduhan untuk kursus ini telah direset. Klik "Download Semua ke Folder" bila ingin mengunduh ulang.',
    });
  };

  const handleDownloadSingle = async (mat: LmsItem) => {
    const [target] = collectDownloadTargets([mat], 'all', 'all', tracking);
    if (!target) {
      setNotice({ ok: false, text: 'Tidak ada tautan file/PDF yang bisa diunduh pada item ini.' });
      return;
    }
    setBusyId(mat.id);
    setNotice(null);
    try {
      const relPath = buildRelativeDownloadPath(settings.downloadFolderPrefix || 'Peta-LMS', course, target);
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
        throw new Error('Unduh otomatis memerlukan ekstensi Chrome.');
      }
      const res = (await chrome.runtime.sendMessage({
        type: 'DOWNLOAD_SINGLE_FILE',
        url: target.url,
        filename: relPath,
        conflictAction: 'overwrite',
      })) as { ok: boolean; error?: string };
      if (!res?.ok) throw new Error(res?.error || 'Download gagal.');
      const nextTracking: AssetTrackingState = {
        ...tracking,
        downloadedKeys: { ...tracking.downloadedKeys, [target.key]: relPath },
      };
      await saveAssetTracking(nextTracking);
      setTracking(nextTracking);
      await onSaveItem({
        ...mat,
        localDownloadedAt: new Date().toISOString(),
        localDownloadPath: relPath,
        updatedAt: new Date().toISOString(),
      });
      setNotice({ ok: true, text: `Diunduh ke Downloads/${relPath}` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Gagal mengunduh file.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleExtractSingleEmbedded = async (mat: LmsItem) => {
    const targets = collectDownloadTargets([mat], 'pdf', 'all', tracking).filter((t) => !t.isExternalDrive);
    if (targets.length === 0) {
      setNotice({ ok: false, text: 'Tidak ada tautan PDF Canvas langsung di item ini (mungkin Google Drive terkunci).' });
      return;
    }
    setBusyId(mat.id);
    setNotice(null);
    try {
      const target = targets[0];
      const res = await extractTextFromCanvasPdfUrl(target.url, settings.maxPdfPagesToExtract);
      if (res.isScanned) {
        setNotice({
          ok: false,
          text: `"${target.title}" kemungkinan PDF hasil scan gambar (${res.extractedPages}/${res.pageCount} hal., teks tidak terbaca).`,
        });
        return;
      }
      const latest = (await getItemById(mat.id)) || mat;
      const marker = `[Lampiran PDF: ${target.title}]`;
      const nextText =
        latest.kind === 'file'
          ? res.text
          : latest.plainText?.includes(marker)
            ? latest.plainText
            : `${latest.plainText ? latest.plainText + '\n\n---\n' : ''}${marker}\n${res.text}`;
      await onSaveItem({
        ...latest,
        plainText: nextText,
        extractedSource: 'pdf_canvas',
        extractedPages: res.extractedPages,
        updatedAt: new Date().toISOString(),
      });
      setNotice({ ok: true, text: `Berhasil mengekstrak ${res.extractedPages}/${res.pageCount} halaman dari "${target.title}".` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Gagal membaca PDF.' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Batch Auto-Download & Auto-Index Panel */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <FolderDown className="w-4 h-4 text-indigo-600" />
              Download & Indeks Massal Otomatis (Tanpa Buka LMS)
            </h3>
            <p className="text-xs text-slate-500">
              Selama sesi login Chrome masih aktif, semua PDF materi & lampiran LK bisa langsung diunduh rapi ke{' '}
              <code className="px-1.5 py-0.5 bg-slate-100 rounded text-[11px]">
                Downloads/{settings.downloadFolderPrefix || 'Peta-LMS'}/.../Topik-X/
              </code>{' '}
              dan diekstrak teksnya untuk AI.
            </p>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 shrink-0">
            {downloadTargets.length} file terdeteksi · {pdfTargetCount} PDF siap indeks
          </span>
        </div>

        <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
          <span>Total item tersync: <strong>{items.length}</strong></span>
          <span>Item file modul: <strong>{items.filter((i) => i.kind === 'file').length}</strong></span>
          <span>Link lampiran/Drive di halaman & tugas: <strong>{items.reduce((acc, i) => acc + (i.embeddedLinks || []).filter((l) => ['canvas_file', 'pdf', 'doc', 'drive'].includes(l.kind)).length, 0)}</strong></span>
          <span>Sumber sync: <strong>{course.source}</strong></span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={dlScope}
            onChange={(e) => setDlScope(e.target.value as DownloadScope)}
            className="text-xs px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200"
          >
            <option value="all">Semua Materi & Lampiran LK</option>
            <option value="pdf">Hanya File PDF</option>
            <option value="lk_doc">Hanya LK / Template / DOCX / PPTX</option>
          </select>

          {topics.length > 0 && (
            <select
              value={dlTopic}
              onChange={(e) => setDlTopic(e.target.value)}
              className="text-xs px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200"
            >
              <option value="all">Semua Topik</option>
              {topics.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}

          <label className="text-xs text-slate-600 inline-flex items-center gap-1.5 cursor-pointer select-none ml-1">
            <input
              type="checkbox"
              checked={skipExisting}
              onChange={(e) => setSkipExisting(e.target.checked)}
              className="rounded accent-indigo-600"
            />
            Lewati yang sudah pernah diunduh/diindeks
          </label>
          <button
            type="button"
            onClick={handleResetDownloadHistory}
            className="text-[11px] font-semibold text-slate-500 hover:text-indigo-700 underline cursor-pointer"
          >
            Reset riwayat unduhan
          </button>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {onSyncNow && (
              <button
                onClick={() => onSyncNow()}
                disabled={syncing || batchProgress !== null}
                className="px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Menyinkronkan...' : 'Tarik Data Ulang'}
              </button>
            )}
            <button
              onClick={handleBatchIndex}
              disabled={batchProgress !== null}
              className="px-3.5 py-2 rounded-lg bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-800 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {batchProgress?.mode === 'index' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
              Indeks Semua PDF (AI)
            </button>
            <button
              onClick={handleBatchDownload}
              disabled={batchProgress !== null}
              className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {batchProgress?.mode === 'download' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              Download Semua ke Folder
            </button>
          </div>
        </div>

        {course.source === 'demo' && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs text-amber-900">
            <strong>Mode Data Demo:</strong> file PDF di demo hanya contoh. Untuk mengunduh file asli dari LMS, login di{' '}
            <code>lms.guru.kemendikdasmen.go.id</code> lalu klik <strong>Tarik Data Ulang</strong>.
          </div>
        )}

        {batchProgress && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span className="truncate pr-2">
                {batchProgress.mode === 'download' ? 'Mengunduh' : 'Mengindeks'}: <strong>{batchProgress.label}</strong>
              </span>
              <span className="shrink-0 font-semibold">
                {batchProgress.done}/{batchProgress.total}
              </span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${batchProgress.mode === 'download' ? 'bg-indigo-600' : 'bg-violet-600'}`}
                style={{
                  width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        {batchFailures.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 space-y-1.5">
            <div className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {batchFailures.length} file perlu dibuka manual (mis. Google Drive terkunci / sesi habis):
            </div>
            <ul className="space-y-1 pl-5 list-disc text-[11px]">
              {batchFailures.map((f, i) => (
                <li key={i}>
                  <a href={safeHttpUrl(f.url)} target="_blank" rel="noreferrer" className="font-semibold underline">
                    {f.title}
                  </a>{' '}
                  — {f.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* AI Q&A box */}
      <div className="bg-gradient-to-br from-violet-50 to-indigo-50 border border-indigo-200 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-violet-600" />
              Tanya Lintas Semua Materi & PDF (Gemini AI)
            </h3>
            <p className="text-xs text-slate-600">
              Misal: "Teori belajar mana di PDF 1 yang cocok untuk masalah kecemasan siswa di Studi Kasus 1?"
            </p>
          </div>
          <label className="px-3 py-2 rounded-lg bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
            <Plus className="w-3.5 h-3.5" />
            Tambah PDF Lokal
            <input
              type="file"
              accept=".pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleAddStandalonePdf(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <form onSubmit={handleAskAi} className="flex gap-2">
          <input
            type="text"
            value={aiQuestion}
            onChange={(e) => setAiQuestion(e.target.value)}
            placeholder="Tanyakan isi PDF, konsep, atau studi kasus..."
            className="flex-1 text-xs px-3.5 py-2.5 rounded-xl bg-white border border-indigo-200 focus:outline-none focus:ring-2 focus:ring-violet-400/40"
          />
          <button
            type="submit"
            disabled={busyAi || !settings.geminiApiKey.trim()}
            className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {busyAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            Tanya AI
          </button>
        </form>

        {!settings.geminiApiKey.trim() && onOpenSettings && (
          <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 flex items-center justify-between gap-2">
            <span>Gemini API Key belum diatur — mode Tanya AI nonaktif.</span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="font-bold underline cursor-pointer shrink-0"
            >
              Atur API Key
            </button>
          </div>
        )}

        {aiAnswer && (
          <div className="bg-white border border-violet-200 rounded-xl p-4 text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
            {aiAnswer}
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`text-xs px-4 py-2.5 rounded-xl border ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Search bar */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari teks di dalam PDF, studi kasus, dan halaman..."
          className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
        />
      </div>

      {/* Materials grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map((mat) => {
          const usedBy = relations
            .filter((r) => r.sourceId === mat.id && !r.disabled)
            .map((r) => itemById.get(r.targetId))
            .filter(Boolean) as LmsItem[];
          const snippet = search.trim() && mat.plainText
            ? (() => {
                const idx = mat.plainText.toLowerCase().indexOf(search.toLowerCase());
                if (idx === -1) return mat.plainText.slice(0, 180);
                return '…' + mat.plainText.slice(Math.max(0, idx - 60), idx + 140) + '…';
              })()
            : (mat.plainText || '').slice(0, 180);

          return (
            <div
              key={mat.id}
              className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${CATEGORY_STYLE[mat.category]}`}>
                      {CATEGORY_LABEL[mat.category]}
                    </span>
                    {mat.extractedPages && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium">
                        {mat.extractedPages} hal. terindeks
                      </span>
                    )}
                    {mat.localDownloadedAt && (
                      <span
                        title={mat.localDownloadPath || 'Sudah diunduh ke folder Downloads'}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium inline-flex items-center gap-0.5"
                      >
                        <CheckCircle2 className="w-2.5 h-2.5" /> Terunduh
                      </span>
                    )}
                    {!mat.plainText && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-medium">
                        Belum diekstrak
                      </span>
                    )}
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 leading-snug">{mat.title}</h4>
                  {mat.fileName && <div className="text-[11px] text-slate-500">{mat.fileName}</div>}
                </div>
                {mat.url && (
                  <a
                    href={safeHttpUrl(mat.url)}
                    target="_blank"
                    rel="noreferrer"
                    className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-500 shrink-0"
                    title="Buka di LMS"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {snippet && (
                <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-100 rounded-lg p-2.5 leading-relaxed">
                  {renderHighlightedSnippet(snippet, search)}
                  {mat.plainText && mat.plainText.length > 180 ? '…' : ''}
                </p>
              )}

              {usedBy.length > 0 && (
                <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-1">
                  <BookOpen className="w-3 h-3 text-indigo-500 mr-0.5" />
                  <span className="font-semibold">Dipakai di:</span>
                  {usedBy.map((u) => (
                    <span
                      key={u.id}
                      className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-medium"
                    >
                      {u.title.length > 32 ? u.title.slice(0, 32) + '…' : u.title}
                    </span>
                  ))}
                </div>
              )}

              {(mat.kind === 'file' ||
                (mat.embeddedLinks || []).some((l) => ['canvas_file', 'pdf', 'doc', 'drive'].includes(l.kind))) && (
                <div className="flex flex-wrap gap-2 mt-auto pt-1">
                  {mat.url && (
                    <button
                      onClick={() => handleDownloadSingle(mat)}
                      disabled={busyId === mat.id}
                      className="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      {busyId === mat.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                      Unduh
                    </button>
                  )}
                  {mat.url && (
                    <button
                      onClick={() =>
                        mat.kind === 'file'
                          ? handleExtractFromCanvas(mat)
                          : handleExtractSingleEmbedded(mat)
                      }
                      disabled={busyId === mat.id}
                      className="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      {busyId === mat.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />}
                      Ekstrak Teks
                    </button>
                  )}
                  <label className="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-700 inline-flex items-center gap-1 cursor-pointer">
                    <FileUp className="w-3 h-3" />
                    Drop / Upload PDF
                    <input
                      type="file"
                      accept=".pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleAttachPdfToItem(mat, f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="md:col-span-2 bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center text-sm text-slate-500">
            Tidak ada materi yang cocok.
          </div>
        )}
      </div>
    </div>
  );
}
