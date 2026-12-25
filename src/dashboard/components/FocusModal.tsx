import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  Loader2,
  PenLine,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppSettings, ItemRelation, LmsItem, WorkGuide, WorkStatus } from '../../types';
import { buildRuleBasedWorkGuide } from '../../lib/mapper';
import { generateDraftWithAI, generateWorkGuideWithAI, refineDraftWithAI } from '../../lib/gemini';
import { extractTextFromCanvasPdfUrl, extractTextFromPdfFile } from '../../lib/pdfReader';
import { exportDraftMarkdown, exportDraftWordDoc } from '../../lib/exporter';
import { CATEGORY_LABEL, CATEGORY_STYLE, RELATION_META, STATUS_META, formatDueDate, safeHttpUrl } from './uiHelpers';
import { SafeMarkdown } from './SafeMarkdown';

interface FocusModalProps {
  task: LmsItem;
  allItems: LmsItem[];
  relations: ItemRelation[];
  guide?: WorkGuide;
  settings: AppSettings;
  onClose: () => void;
  onOpenSettings: () => void;
  onSaveItem: (updated: LmsItem) => Promise<void>;
  onSaveGuide: (guide: WorkGuide) => Promise<void>;
}

export function FocusModal({
  task,
  allItems,
  relations,
  guide: storedGuide,
  settings,
  onClose,
  onOpenSettings,
  onSaveItem,
  onSaveGuide,
}: FocusModalProps) {
  const [rightTab, setRightTab] = useState<'guide' | 'draft'>('guide');
  const [draftView, setDraftView] = useState<'edit' | 'preview'>('edit');
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [draft, setDraft] = useState(task.draftContent || '');
  const [prevDraftBackup, setPrevDraftBackup] = useState<string | null>(null);
  const [refineInstruction, setRefineInstruction] = useState('');
  const [busyRefine, setBusyRefine] = useState(false);
  const [notes, setNotes] = useState(task.userNotes || '');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busyGuide, setBusyGuide] = useState(false);
  const [busyDraft, setBusyDraft] = useState(false);
  const [busyExtract, setBusyExtract] = useState(false);
  const [busyInject, setBusyInject] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const isDirty = draft !== (task.draftContent || '') || notes !== (task.userNotes || '');

  const handleRequestClose = useCallback(() => {
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleRequestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRequestClose]);

  const itemById = useMemo(() => new Map(allItems.map((i) => [i.id, i])), [allItems]);

  const linkedMaterials = useMemo(() => {
    return relations
      .filter((r) => r.targetId === task.id && !r.disabled)
      .map((r) => {
        const item = itemById.get(r.sourceId);
        return item ? { item, relation: r } : null;
      })
      .filter((x): x is { item: LmsItem; relation: ItemRelation } => x !== null);
  }, [relations, task.id, itemById]);

  const activeGuide = useMemo(() => {
    return storedGuide || buildRuleBasedWorkGuide(task, linkedMaterials);
  }, [storedGuide, task, linkedMaterials]);

  useEffect(() => {
    setDraft(task.draftContent || '');
    setNotes(task.userNotes || '');
    if (linkedMaterials.length > 0) {
      setSelectedMaterialId(linkedMaterials[0].item.id);
    } else {
      setSelectedMaterialId(null);
    }
  }, [task.id]);

  const selectedMaterial = selectedMaterialId ? itemById.get(selectedMaterialId) : undefined;
  const due = formatDueDate(task.dueAt);

  const handleToggleChecklist = async (stepId: string) => {
    const nextDone = { ...(task.checklistDone || {}), [stepId]: !task.checklistDone?.[stepId] };
    await onSaveItem({
      ...task,
      checklistDone: nextDone,
      status: task.status === 'not_started' ? 'in_progress' : task.status,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleStatusChange = async (status: WorkStatus) => {
    await onSaveItem({ ...task, status, updatedAt: new Date().toISOString() });
  };

  const handleSaveNotesAndDraft = async (nextDraft = draft, nextNotes = notes) => {
    const status: WorkStatus =
      nextDraft.trim().length > 20 && (task.status === 'not_started' || task.status === 'in_progress')
        ? 'draft_ready'
        : task.status;
    await onSaveItem({
      ...task,
      userNotes: nextNotes,
      draftContent: nextDraft,
      draftUpdatedAt: new Date().toISOString(),
      status,
      updatedAt: new Date().toISOString(),
    });
    setFeedback({ ok: true, text: 'Catatan & draf tersimpan di lokal browser.' });
  };

  const handleGenerateAiGuide = async () => {
    setBusyGuide(true);
    setFeedback(null);
    try {
      const nextGuide = await generateWorkGuideWithAI(settings, task, linkedMaterials);
      await onSaveGuide(nextGuide);
      setFeedback({ ok: true, text: `Panduan AI berhasil dibuat (${settings.geminiModel}).` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Gagal membuat panduan AI.' });
    } finally {
      setBusyGuide(false);
    }
  };

  const handleGenerateAiDraft = async () => {
    setBusyDraft(true);
    setFeedback(null);
    try {
      const text = await generateDraftWithAI(settings, task, linkedMaterials, notes);
      if (draft.trim()) setPrevDraftBackup(draft);
      setDraft(text);
      setRightTab('draft');
      await handleSaveNotesAndDraft(text, notes);
      setFeedback({
        ok: true,
        text: 'Draf AI siap! Lengkapi bagian [placeholder] dengan pengalaman kelas Anda sebelum dikirim.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Gagal membuat draf AI.' });
    } finally {
      setBusyDraft(false);
    }
  };

  const handleRefineDraft = async (instructionText = refineInstruction) => {
    if (!draft.trim() || !instructionText.trim()) return;
    setBusyRefine(true);
    setFeedback(null);
    try {
      setPrevDraftBackup(draft);
      const revised = await refineDraftWithAI(settings, task, draft, instructionText, linkedMaterials);
      setDraft(revised);
      setRefineInstruction('');
      setFeedback({
        ok: true,
        text: 'Draf berhasil direvisi AI. Gunakan "Undo Revisi" bila ingin kembali ke versi sebelumnya.',
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Gagal merevisi draf AI.' });
    } finally {
      setBusyRefine(false);
    }
  };

  const handleExtractPdfFromCanvas = async (mat: LmsItem) => {
    setBusyExtract(true);
    setFeedback(null);
    try {
      const result = await extractTextFromCanvasPdfUrl(mat.url, settings.maxPdfPagesToExtract);
      if (result.isScanned) {
        setFeedback({
          ok: false,
          text: `"${mat.title}" kemungkinan PDF hasil scan gambar (${result.extractedPages}/${result.pageCount} hal., teks tidak terbaca).`,
        });
        return;
      }
      await onSaveItem({
        ...mat,
        plainText: result.text,
        extractedSource: 'pdf_canvas',
        extractedPages: result.extractedPages,
        updatedAt: new Date().toISOString(),
      });
      setFeedback({
        ok: true,
        text: `Berhasil membaca ${result.extractedPages}/${result.pageCount} halaman dari "${mat.title}".`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Gagal membaca PDF dari LMS.' });
    } finally {
      setBusyExtract(false);
    }
  };

  const handleUploadLocalPdf = async (mat: LmsItem, file: File) => {
    setBusyExtract(true);
    setFeedback(null);
    try {
      const result = await extractTextFromPdfFile(file, settings.maxPdfPagesToExtract);
      if (result.isScanned) {
        setFeedback({
          ok: false,
          text: `PDF lokal "${file.name}" kemungkinan hasil scan gambar (${result.extractedPages}/${result.pageCount} hal., teks tidak terbaca).`,
        });
        return;
      }
      await onSaveItem({
        ...mat,
        fileName: mat.fileName || file.name,
        plainText: result.text,
        extractedSource: 'pdf_local',
        extractedPages: result.extractedPages,
        updatedAt: new Date().toISOString(),
      });
      setFeedback({
        ok: true,
        text: `PDF lokal "${file.name}" terbaca (${result.extractedPages}/${result.pageCount} halaman).`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Gagal membaca file PDF.' });
    } finally {
      setBusyExtract(false);
    }
  };

  const handleInjectToLms = async () => {
    if (!draft.trim()) {
      setFeedback({ ok: false, text: 'Draf masih kosong. Tulis atau buat draf terlebih dahulu.' });
      return;
    }
    setBusyInject(true);
    setFeedback(null);
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
        setFeedback({ ok: false, text: 'Fitur sisipkan draf memerlukan ekstensi Chrome.' });
        return;
      }
      const res = (await chrome.runtime.sendMessage({
        type: 'INJECT_DRAFT_TO_LMS',
        targetUrl: task.url,
        content: draft,
      })) as { ok: boolean; message: string };
      setFeedback({ ok: !!res?.ok, text: res?.message || 'Selesai memproses penyisipan.' });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menghubungi ekstensi/tab LMS.',
      });
    } finally {
      setBusyInject(false);
    }
  };

  const hasKey = Boolean(settings.geminiApiKey.trim());
  const materialSupportsPdfUpload =
    selectedMaterial &&
    (selectedMaterial.kind === 'file' ||
      (selectedMaterial.embeddedLinks || []).some((l) =>
        ['canvas_file', 'pdf', 'drive'].includes(l.kind),
      ));

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleRequestClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="focus-modal-title"
        className="bg-slate-50 w-full max-w-[1440px] h-[94vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Top bar */}
        <div className="bg-white border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${CATEGORY_STYLE[task.category]}`}>
                {CATEGORY_LABEL[task.category]}
              </span>
              {task.merdekaStage && (
                <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                  {task.merdekaStage}
                </span>
              )}
              <span className={`text-[11px] ${due.overdue ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
                · {due.text}
              </span>
              {isDirty && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                  Belum disimpan
                </span>
              )}
            </div>
            <h2 id="focus-modal-title" className="text-base font-bold text-slate-900 truncate">{task.title}</h2>
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Ubah status tugas"
              value={task.status}
              onChange={(e) => handleStatusChange(e.target.value as WorkStatus)}
              className={`text-xs font-semibold px-2.5 py-1.5 rounded-lg border cursor-pointer ${STATUS_META[task.status].badge}`}
            >
              {Object.entries(STATUS_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
            <a
              href={safeHttpUrl(task.url)}
              target="_blank"
              rel="noreferrer"
              aria-label="Buka tugas di LMS"
              className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1"
            >
              Buka LMS <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={handleRequestClose}
              aria-label="Tutup jendela fokus"
              className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              title="Tutup (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Unsaved changes bar */}
        {confirmDiscard && (
          <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span className="font-semibold">Ada perubahan draf/catatan yang belum disimpan.</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await handleSaveNotesAndDraft();
                  setConfirmDiscard(false);
                  onClose();
                }}
                className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
              >
                Simpan & Tutup
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer"
              >
                Tutup Tanpa Simpan
              </button>
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="px-2 py-1 font-semibold opacity-75 hover:opacity-100 cursor-pointer"
              >
                Batal
              </button>
            </div>
          </div>
        )}

        {/* Feedback bar */}
        {feedback && (
          <div
            className={`px-5 py-2 text-xs font-medium border-b shrink-0 flex items-center justify-between ${
              feedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{feedback.text}</span>
            <button onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Split body */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* LEFT: Instructions + Linked Materials + Notes */}
          <div className="lg:col-span-5 border-r border-slate-200 bg-white flex flex-col min-h-0 overflow-y-auto p-4 space-y-4">
            {/* Task instructions */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Instruksi Tugas
              </div>
              <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                {task.plainText || 'Instruksi belum tersedia. Klik "Buka LMS" di atas atau sync ulang.'}
              </p>
            </div>

            {/* Linked materials selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
                  Materi Terkait ({linkedMaterials.length})
                </div>
              </div>

              {linkedMaterials.length === 0 ? (
                <div className="text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl p-4 text-center">
                  Belum ada materi terhubung. Hubungkan lewat tab <strong>Peta Materi</strong>.
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {linkedMaterials.map(({ item, relation }) => {
                    const active = item.id === selectedMaterialId;
                    return (
                      <button
                        key={item.id}
                        onClick={() => setSelectedMaterialId(item.id)}
                        className={`text-left text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition cursor-pointer ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : `${RELATION_META[relation.type].badge} hover:opacity-90`
                        }`}
                      >
                        {item.title.length > 36 ? item.title.slice(0, 36) + '…' : item.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedMaterial && (
                <div className="border border-slate-200 rounded-xl p-3.5 space-y-2.5 bg-slate-50/70">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900">{selectedMaterial.title}</div>
                      {selectedMaterial.fileName && (
                        <div className="text-[10px] text-slate-500">{selectedMaterial.fileName}</div>
                      )}
                    </div>
                    <a
                      href={safeHttpUrl(selectedMaterial.url)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[10px] font-semibold text-indigo-600 hover:underline shrink-0 inline-flex items-center gap-0.5"
                    >
                      Buka <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  {/* Action to extract PDF */}
                  {materialSupportsPdfUpload && (
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedMaterial.kind === 'file' && (
                        <button
                          onClick={() => handleExtractPdfFromCanvas(selectedMaterial)}
                          disabled={busyExtract}
                          className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          {busyExtract ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />}
                          Baca PDF dari LMS
                        </button>
                      )}
                      <label className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-700 inline-flex items-center gap-1 cursor-pointer">
                        <FileUp className="w-3 h-3" />
                        Upload PDF Lokal
                        <input
                          type="file"
                          accept=".pdf"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadLocalPdf(selectedMaterial, f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  )}

                  {/* Relation reason */}
                  {(() => {
                    const rel = linkedMaterials.find((m) => m.item.id === selectedMaterial.id)?.relation;
                    if (!rel) return null;
                    return (
                      <div className="text-[11px] bg-indigo-50 border border-indigo-100 text-indigo-900 rounded-lg p-2">
                        <strong>Alasan keterkaitan:</strong> {rel.reason}
                        {rel.pageHint ? ` (${rel.pageHint})` : ''}
                      </div>
                    );
                  })()}

                  <div className="max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-lg p-2.5 text-[11px] text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {selectedMaterial.plainText
                      ? selectedMaterial.plainText
                      : 'Teks materi belum diekstrak. Klik "Baca PDF dari LMS" atau upload file PDF lokal agar bisa dibaca & dianalisis AI.'}
                  </div>
                </div>
              )}
            </div>

            {/* Personal notes */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Catatan Pribadi / Konteks Kelas Anda
                </label>
                <button
                  onClick={() => handleSaveNotesAndDraft()}
                  className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                >
                  Simpan Catatan
                </button>
              </div>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={4}
                placeholder="Mis. Kelas X RPL 1, materi perulangan Python, kendala siswa kurang terbiasa debugging..."
                className="w-full text-xs p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
          </div>

          {/* RIGHT: Work Guide & Draft Editor */}
          <div className="lg:col-span-7 flex flex-col min-h-0 bg-slate-50">
            <div className="bg-white border-b border-slate-200 px-4 pt-3 flex items-center justify-between gap-2 shrink-0">
              <div className="flex gap-1">
                <button
                  onClick={() => setRightTab('guide')}
                  className={`px-3.5 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                    rightTab === 'guide'
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Panduan & Checklist
                </button>
                <button
                  onClick={() => setRightTab('draft')}
                  className={`px-3.5 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                    rightTab === 'draft'
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Draf Jawaban {draft ? '•' : ''}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pb-2">
                {!hasKey && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isDirty) {
                        setConfirmDiscard(true);
                        return;
                      }
                      onOpenSettings();
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[11px] font-semibold cursor-pointer"
                  >
                    Aktifkan AI → API Key
                  </button>
                )}
                <button
                  onClick={handleGenerateAiGuide}
                  disabled={busyGuide || !hasKey}
                  title={hasKey ? 'Susun panduan step-by-step dengan Gemini AI' : 'Isi Gemini API Key di Pengaturan'}
                  className="px-2.5 py-1.5 rounded-lg bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-800 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                >
                  {busyGuide ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                  Panduan AI
                </button>
                <button
                  onClick={handleGenerateAiDraft}
                  disabled={busyDraft || !hasKey}
                  title={hasKey ? 'Buatkan draf jawaban berbasis materi terhubung' : 'Isi Gemini API Key di Pengaturan'}
                  className="px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                >
                  {busyDraft ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                  Buat Draf AI
                </button>
              </div>
            </div>

            {rightTab === 'guide' ? (
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">
                      Ringkasan Tugas
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      {activeGuide.generatedBy === 'ai' ? `AI (${activeGuide.model || 'Gemini'})` : 'Otomatis Lokal'} · ~{activeGuide.estimatedMinutes} mnt
                    </span>
                  </div>
                  <p className="text-xs text-slate-800 leading-relaxed">{activeGuide.summary}</p>
                  <div className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200">
                    <strong>Format Output:</strong> {activeGuide.outputFormat}
                  </div>
                </div>

                {/* Step-by-step checklist */}
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 shadow-xs">
                  <div className="text-xs font-bold text-slate-900">Langkah Pengerjaan (Checklist)</div>
                  <div className="space-y-2">
                    {activeGuide.steps.map((step, idx) => {
                      const checked = Boolean(task.checklistDone?.[step.id]);
                      return (
                        <label
                          key={step.id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${
                            checked
                              ? 'bg-emerald-50/70 border-emerald-200'
                              : 'bg-slate-50 border-slate-200 hover:border-indigo-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleChecklist(step.id)}
                            className="mt-0.5 rounded accent-emerald-600"
                          />
                          <div className="space-y-0.5">
                            <div className={`text-xs font-semibold ${checked ? 'line-through text-slate-500' : 'text-slate-900'}`}>
                              {idx + 1}. {step.title}
                            </div>
                            <p className="text-[11px] text-slate-600 leading-relaxed">{step.detail}</p>
                            {step.sourceRef && (
                              <span className="inline-block text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 mt-0.5">
                                Acuan: {step.sourceRef}
                              </span>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* How to use each material */}
                {activeGuide.materialUsage.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 shadow-xs">
                    <div className="text-xs font-bold text-slate-900">Cara Memakai Tiap Materi</div>
                    <div className="space-y-2">
                      {activeGuide.materialUsage.map((mu, i) => (
                        <div key={i} className="text-xs bg-indigo-50/60 border border-indigo-100 rounded-lg p-2.5">
                          <div className="font-semibold text-indigo-900">{mu.materialTitle}</div>
                          <p className="text-[11px] text-slate-700 mt-0.5 leading-relaxed">{mu.howToUse}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Rubric tips */}
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 shadow-xs">
                  <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Checklist Rubrik & Kualitas Jawaban
                  </div>
                  <ul className="space-y-1.5 text-[11px] text-slate-700 list-disc pl-4">
                    {activeGuide.rubricTips.map((tip, i) => (
                      <li key={i} className="leading-relaxed">
                        {tip}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col min-h-0 p-4 gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex-1 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-[11px] text-amber-900">
                    <strong>Review dulu sebelum kirim:</strong> Tombol "Sisipkan ke Editor LMS" hanya menempelkan draf — <strong>tidak pernah auto-submit</strong>.
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden shrink-0">
                    <button
                      type="button"
                      onClick={() => setDraftView('edit')}
                      aria-pressed={draftView === 'edit'}
                      className={`px-2.5 py-1.5 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                        draftView === 'edit' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <PenLine className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftView('preview')}
                      aria-pressed={draftView === 'preview'}
                      className={`px-2.5 py-1.5 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                        draftView === 'preview' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Eye className="w-3 h-3" /> Pratinjau
                    </button>
                  </div>
                </div>
                {draftView === 'edit' ? (
                  <textarea
                    aria-label="Editor draf jawaban"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Tulis draf jawaban Anda di sini, atau klik tombol 'Buat Draf AI' di kanan atas..."
                    className="flex-1 w-full p-4 rounded-xl border border-slate-200 bg-white text-xs leading-relaxed font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/30 resize-none"
                  />
                ) : (
                  <div className="flex-1 w-full p-4 rounded-xl border border-slate-200 bg-white overflow-y-auto">
                    {draft.trim() ? (
                      <SafeMarkdown content={draft} />
                    ) : (
                      <div className="text-xs text-slate-400">Belum ada draf untuk dipratinjau.</div>
                    )}
                  </div>
                )}

                {/* AI Refine bar */}
                {draft.trim() && (
                  <div className="bg-white border border-slate-200 rounded-xl p-2.5 space-y-2 shrink-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold text-slate-500 uppercase mr-1">Revisi Cepat AI:</span>
                      {[
                        'Ringkas menjadi sekitar 250 kata yang padat',
                        'Ubah ke format tabel LK yang rapi',
                        'Tambahkan penekanan refleksi & rubrik',
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          disabled={!hasKey || busyRefine}
                          onClick={() => handleRefineDraft(preset)}
                          className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-800 disabled:opacity-50 cursor-pointer"
                        >
                          {preset.split(' ').slice(0, 3).join(' ')}
                        </button>
                      ))}
                      {prevDraftBackup !== null && (
                        <button
                          type="button"
                          onClick={() => {
                            setDraft(prevDraftBackup);
                            setPrevDraftBackup(null);
                          }}
                          className="ml-auto text-[10px] font-bold text-amber-700 hover:underline cursor-pointer"
                        >
                          Undo Revisi
                        </button>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        aria-label="Instruksi revisi draf AI"
                        value={refineInstruction}
                        onChange={(e) => setRefineInstruction(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && hasKey && !busyRefine) {
                            e.preventDefault();
                            handleRefineDraft();
                          }
                        }}
                        placeholder="Mis. Tambahkan contoh kasus siswa kelas XI RPL..."
                        className="flex-1 text-xs px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={!hasKey || busyRefine || !refineInstruction.trim()}
                        onClick={() => handleRefineDraft()}
                        className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        {busyRefine ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                        Revisi
                      </button>
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleSaveNotesAndDraft()}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" /> Simpan Draf
                    </button>
                    <button
                      onClick={() => exportDraftMarkdown({ ...task, draftContent: draft })}
                      className="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> .MD
                    </button>
                    <button
                      onClick={() => exportDraftWordDoc({ ...task, draftContent: draft })}
                      className="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Word (.doc)
                    </button>
                  </div>

                  <button
                    onClick={handleInjectToLms}
                    disabled={busyInject}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    {busyInject ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    Sisipkan ke Editor LMS
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
