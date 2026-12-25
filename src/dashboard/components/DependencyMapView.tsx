import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  GitBranch,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Course, ItemRelation, LmsItem, RelationType } from '../../types';
import { MERDEKA_ORDER } from '../../lib/mapper';
import { CATEGORY_LABEL, CATEGORY_STYLE, RELATION_META, STATUS_META } from './uiHelpers';

interface DependencyMapViewProps {
  course: Course;
  items: LmsItem[];
  relations: ItemRelation[];
  hasGeminiKey: boolean;
  onOpenFocus: (item: LmsItem) => void;
  onOpenSettings: () => void;
  onRunAutoMap: () => Promise<void>;
  onRunAiMap: (task: LmsItem) => Promise<void>;
  onAddManualRelation: (sourceId: string, targetId: string, type: RelationType, reason: string) => Promise<void>;
  onToggleRelation: (rel: ItemRelation) => Promise<void>;
  onDeleteRelation: (relId: string) => Promise<void>;
}

interface EdgeCoord {
  rel: ItemRelation;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function DependencyMapView({
  course,
  items,
  relations,
  hasGeminiKey,
  onOpenFocus,
  onOpenSettings,
  onRunAutoMap,
  onRunAiMap,
  onAddManualRelation,
  onToggleRelation,
  onDeleteRelation,
}: DependencyMapViewProps) {
  const [selectedTopic, setSelectedTopic] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAddLink, setShowAddLink] = useState(false);
  const [newSourceId, setNewSourceId] = useState('');
  const [newTargetId, setNewTargetId] = useState('');
  const [newType, setNewType] = useState<RelationType>('wajib');
  const [newReason, setNewReason] = useState('');
  const [busyAi, setBusyAi] = useState(false);
  const [busyAuto, setBusyAuto] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const inspectorRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [edges, setEdges] = useState<EdgeCoord[]>([]);
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 480 });

  const topics = useMemo(() => {
    const s = new Set<string>();
    items.forEach((i) => {
      if (i.topicNumber !== undefined) s.add(`Topik ${i.topicNumber}`);
    });
    return Array.from(s).sort();
  }, [items]);

  const visibleItems = useMemo(() => {
    return items.filter((i) => {
      if (i.kind === 'subheader') return false;
      if (selectedTopic !== 'all' && `Topik ${i.topicNumber}` !== selectedTopic) return false;
      return true;
    });
  }, [items, selectedTopic]);

  const visibleIds = useMemo(() => new Set(visibleItems.map((i) => i.id)), [visibleItems]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // 3 clear columns representing workflow:
  // Col 1: Materi Sumber (PDF, Bacaan, Video, Studi Kasus file, Template)
  // Col 2: Tugas Inti (Mulai dari Diri, LK, LK Studi Kasus, Diskusi)
  // Col 3: Sintesis & Aksi Nyata (Koneksi Antar Materi, Aksi Nyata, Evaluasi/Kuis)
  const columns = useMemo(() => {
    const sortFn = (a: LmsItem, b: LmsItem) => {
      if ((a.topicNumber || 99) !== (b.topicNumber || 99)) return (a.topicNumber || 99) - (b.topicNumber || 99);
      const sa = MERDEKA_ORDER[a.merdekaStage || 'Pengantar / Umum'];
      const sb = MERDEKA_ORDER[b.merdekaStage || 'Pengantar / Umum'];
      if (sa !== sb) return sa - sb;
      return (a.itemPosition || 0) - (b.itemPosition || 0);
    };

    const colSources = visibleItems.filter((i) => !i.isTask).sort(sortFn);
    const colTasks = visibleItems
      .filter(
        (i) =>
          i.isTask &&
          i.category !== 'aksi_nyata' &&
          i.merdekaStage !== 'Koneksi Antar Materi' &&
          i.merdekaStage !== 'Aksi Nyata' &&
          i.merdekaStage !== 'Evaluasi / Ujian',
      )
      .sort(sortFn);
    const colSynthesis = visibleItems
      .filter(
        (i) =>
          i.isTask &&
          (i.category === 'aksi_nyata' ||
            i.merdekaStage === 'Koneksi Antar Materi' ||
            i.merdekaStage === 'Aksi Nyata' ||
            i.merdekaStage === 'Evaluasi / Ujian'),
      )
      .sort(sortFn);

    return [
      { id: 'sources', title: '1. Materi Sumber (PDF / Studi Kasus)', subtitle: 'Dibaca & dijadikan acuan', items: colSources },
      { id: 'tasks', title: '2. LK, Studi Kasus & Diskusi', subtitle: 'Dikerjakan dari materi sumber', items: colTasks },
      { id: 'synthesis', title: '3. Koneksi, Aksi Nyata & Evaluasi', subtitle: 'Tahap lanjutan & puncak', items: colSynthesis },
    ];
  }, [visibleItems]);

  const activeRelations = useMemo(
    () =>
      relations.filter(
        (r) => !r.disabled && visibleIds.has(r.sourceId) && visibleIds.has(r.targetId),
      ),
    [relations, visibleIds],
  );

  // Highlight connected edges/nodes when one node is selected
  const highlightedIds = useMemo(() => {
    const s = new Set<string>();
    if (!selectedId) return s;
    s.add(selectedId);
    for (const r of activeRelations) {
      if (r.sourceId === selectedId) s.add(r.targetId);
      if (r.targetId === selectedId) s.add(r.sourceId);
    }
    return s;
  }, [selectedId, activeRelations]);

  useEffect(() => {
    if (selectedId && !visibleIds.has(selectedId)) {
      setSelectedId(null);
    }
  }, [selectedTopic, visibleIds, selectedId]);

  useEffect(() => {
    const computeEdges = () => {
      const container = canvasRef.current;
      if (!container) return;
      const cRect = container.getBoundingClientRect();
      setCanvasSize({ w: Math.max(container.scrollWidth, 600), h: Math.max(container.scrollHeight, 360) });
      const next: EdgeCoord[] = [];
      for (const rel of activeRelations) {
        const sEl = nodeRefs.current[rel.sourceId];
        const tEl = nodeRefs.current[rel.targetId];
        if (!sEl || !tEl) continue;
        const sr = sEl.getBoundingClientRect();
        const tr = tEl.getBoundingClientRect();
        const sameColumn = Math.abs(sr.left - tr.left) < 40;
        const x1 = sr.right - cRect.left;
        const y1 = sr.top - cRect.top + sr.height / 2;
        const x2 = sameColumn ? tr.right - cRect.left : tr.left - cRect.left;
        const y2 = tr.top - cRect.top + tr.height / 2;
        next.push({ rel, x1, y1, x2, y2 });
      }
      setEdges(next);
    };

    const raf = requestAnimationFrame(computeEdges);
    window.addEventListener('resize', computeEdges);
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && canvasRef.current) {
      ro = new ResizeObserver(() => requestAnimationFrame(computeEdges));
      ro.observe(canvasRef.current);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', computeEdges);
      ro?.disconnect();
    };
  }, [activeRelations, columns, selectedTopic, items]);

  const selectedItem = selectedId ? itemById.get(selectedId) : undefined;
  const incomingForSelected = selectedId
    ? relations.filter((r) => r.targetId === selectedId)
    : [];
  const outgoingForSelected = selectedId
    ? relations.filter((r) => r.sourceId === selectedId)
    : [];

  const handleRunAiOnSelected = async () => {
    if (!selectedItem || !selectedItem.isTask) return;
    setBusyAi(true);
    setAiMessage(null);
    try {
      await onRunAiMap(selectedItem);
      setAiMessage('Analisis relasi AI selesai! Lihat alasan & halaman rujukan di panel kanan.');
    } catch (err) {
      setAiMessage(err instanceof Error ? err.message : 'Gagal menjalankan AI.');
    } finally {
      setBusyAi(false);
    }
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSourceId || !newTargetId || newSourceId === newTargetId) return;
    await onAddManualRelation(
      newSourceId,
      newTargetId,
      newType,
      newReason.trim() || 'Tautan manual oleh pengguna.',
    );
    setNewReason('');
    setShowAddLink(false);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mr-1">
            <GitBranch className="w-4 h-4 text-indigo-600" />
            Filter Topik:
          </div>
          <button
            onClick={() => setSelectedTopic('all')}
            className={`text-xs font-semibold px-3 py-1.5 rounded-lg border cursor-pointer transition ${
              selectedTopic === 'all'
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Semua
          </button>
          {topics.map((t) => (
            <button
              key={t}
              onClick={() => setSelectedTopic(t)}
              className={`text-xs font-semibold px-3 py-1.5 rounded-lg border cursor-pointer transition ${
                selectedTopic === t
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={async () => {
              setBusyAuto(true);
              try {
                await onRunAutoMap();
              } finally {
                setBusyAuto(false);
              }
            }}
            disabled={busyAuto}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAuto ? 'animate-spin' : ''}`} />
            Petakan Ulang Otomatis
          </button>
          <button
            onClick={() => {
              setNewTargetId(selectedItem?.isTask ? selectedItem.id : '');
              setNewSourceId(selectedItem && !selectedItem.isTask ? selectedItem.id : '');
              setShowAddLink((v) => !v);
            }}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Hubungkan Manual
          </button>
        </div>
      </div>

      {/* Add manual relation form */}
      {showAddLink && (
        <form
          onSubmit={handleAddLink}
          className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-3 space-y-1">
            <label className="text-[11px] font-bold text-indigo-900">Sumber (PDF / Studi Kasus / Tugas Awal)</label>
            <select
              required
              value={newSourceId}
              onChange={(e) => setNewSourceId(e.target.value)}
              className="w-full text-xs p-2 rounded-lg border border-indigo-200 bg-white"
            >
              <option value="">-- Pilih sumber --</option>
              {items.filter((i) => i.kind !== 'subheader').map((i) => (
                <option key={i.id} value={i.id}>
                  {i.title}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3 space-y-1">
            <label className="text-[11px] font-bold text-indigo-900">Target (LK / Tugas yang Dijawab)</label>
            <select
              required
              value={newTargetId}
              onChange={(e) => setNewTargetId(e.target.value)}
              className="w-full text-xs p-2 rounded-lg border border-indigo-200 bg-white"
            >
              <option value="">-- Pilih target --</option>
              {items.filter((i) => i.kind !== 'subheader').map((i) => (
                <option key={i.id} value={i.id}>
                  {i.title}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] font-bold text-indigo-900">Jenis Relasi</label>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as RelationType)}
              className="w-full text-xs p-2 rounded-lg border border-indigo-200 bg-white"
            >
              {Object.entries(RELATION_META).map(([key, meta]) => (
                <option key={key} value={key}>
                  {meta.label}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3 space-y-1">
            <label className="text-[11px] font-bold text-indigo-900">Alasan / Halaman</label>
            <input
              type="text"
              value={newReason}
              onChange={(e) => setNewReason(e.target.value)}
              placeholder="Mis. Hal. 4 untuk jawab butir 2 LK 1"
              className="w-full text-xs p-2 rounded-lg border border-indigo-200 bg-white"
            />
          </div>
          <div className="md:col-span-1">
            <button
              type="submit"
              className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              Simpan
            </button>
          </div>
        </form>
      )}

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 px-1">
        <span className="font-semibold">Legenda garis:</span>
        {Object.entries(RELATION_META).map(([k, v]) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 rounded-full" style={{ backgroundColor: v.stroke }} />
            {v.label}
          </span>
        ))}
        <span className="text-slate-400 ml-auto">Klik kotak mana pun untuk menyorot relasinya</span>
      </div>

      {/* Main layout: Graph + Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Interactive SVG + column cards graph */}
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs overflow-x-auto">
          <div ref={canvasRef} className="relative min-w-[700px]">
            <svg
              width={canvasSize.w}
              height={canvasSize.h}
              className="absolute inset-0 pointer-events-none z-0"
            >
              <defs>
                {Object.entries(RELATION_META).map(([k, v]) => (
                  <marker
                    key={k}
                    id={`arrow-${k}`}
                    markerWidth="8"
                    markerHeight="8"
                    refX="6"
                    refY="3"
                    orient="auto"
                  >
                    <path d="M0,0 L0,6 L6,3 z" fill={v.stroke} />
                  </marker>
                ))}
              </defs>
              {edges.map(({ rel, x1, y1, x2, y2 }, edgeIdx) => {
                const isSelectedEdge =
                  !selectedId || rel.sourceId === selectedId || rel.targetId === selectedId;
                const sameCol = Math.abs(x1 - x2) < 40;
                const arcOffset = 28 + (edgeIdx % 4) * 16;
                const d = sameCol
                  ? `M ${x1} ${y1} C ${x1 + arcOffset} ${y1}, ${x2 + arcOffset} ${y2}, ${x2} ${y2}`
                  : `M ${x1} ${y1} C ${x1 + (x2 - x1) * 0.5} ${y1}, ${x2 - (x2 - x1) * 0.5} ${y2}, ${x2} ${y2}`;
                const stroke = RELATION_META[rel.type].stroke;
                return (
                  <path
                    key={rel.id}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={selectedId && isSelectedEdge ? 2.5 : 1.5}
                    strokeDasharray={rel.type === 'referensi' ? '4 4' : undefined}
                    opacity={selectedId ? (isSelectedEdge ? 0.95 : 0.12) : 0.55}
                    markerEnd={`url(#arrow-${rel.type})`}
                  />
                );
              })}
            </svg>

            <div className="relative z-10 grid grid-cols-3 gap-12">
              {columns.map((col) => (
                <div key={col.id} className="space-y-3">
                  <div className="pb-2 border-b border-slate-100">
                    <div className="text-xs font-bold text-slate-800">{col.title}</div>
                    <div className="text-[10px] text-slate-400">{col.subtitle}</div>
                  </div>
                  <div className="space-y-3">
                    {col.items.map((item) => {
                      const isSelected = selectedId === item.id;
                      const isDimmed = selectedId !== null && !highlightedIds.has(item.id);
                      const st = STATUS_META[item.status];
                      return (
                        <button
                          key={item.id}
                          ref={(el) => {
                            nodeRefs.current[item.id] = el;
                          }}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => {
                            const nextId = isSelected ? null : item.id;
                            setSelectedId(nextId);
                            if (nextId && window.innerWidth < 1280) {
                              setTimeout(() => {
                                inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                              }, 60);
                            }
                          }}
                          className={`w-full text-left rounded-xl border p-3 transition shadow-xs cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-50 border-indigo-500 ring-2 ring-indigo-200'
                              : 'bg-white border-slate-200 hover:border-indigo-300'
                          } ${isDimmed ? 'opacity-30' : 'opacity-100'}`}
                        >
                          <div className="flex items-center justify-between gap-1 mb-1">
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${CATEGORY_STYLE[item.category]}`}>
                              {CATEGORY_LABEL[item.category]}
                            </span>
                            {item.isTask && (
                              <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-slate-500">
                                <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                                {st.label}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-slate-900 leading-snug line-clamp-2">
                            {item.title}
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
                            <span>{item.topicNumber ? `Topik ${item.topicNumber}` : item.merdekaStage}</span>
                            {item.extractedSource && (
                              <span className="text-emerald-600 font-medium">Teks siap</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                    {col.items.length === 0 && (
                      <div className="text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-xl p-4 text-center">
                        Kosong pada filter ini
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Inspector Panel */}
        <div
          ref={inspectorRef}
          className="xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-4 sticky top-4"
        >
          {!selectedItem ? (
            <div className="py-10 text-center space-y-2 text-slate-500">
              <Link2 className="w-8 h-8 mx-auto text-slate-300" />
              <div className="text-sm font-semibold text-slate-700">Pilih Item di Peta</div>
              <p className="text-xs leading-relaxed">
                Klik salah satu materi (PDF / Studi Kasus) atau tugas (LK / Diskusi / Aksi Nyata) untuk melihat keterkaitannya, alasan relasi, dan menjalankan analisis AI.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${CATEGORY_STYLE[selectedItem.category]}`}>
                    {CATEGORY_LABEL[selectedItem.category]}
                  </span>
                  {selectedItem.merdekaStage && (
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                      {selectedItem.merdekaStage}
                    </span>
                  )}
                </div>
                <h3 className="text-sm font-bold text-slate-900 leading-snug">{selectedItem.title}</h3>
                {selectedItem.moduleName && (
                  <p className="text-[11px] text-slate-500">{selectedItem.moduleName}</p>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {selectedItem.isTask && (
                  <button
                    onClick={() => onOpenFocus(selectedItem)}
                    className="flex-1 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Buka Panduan & Kerjakan
                  </button>
                )}
                {selectedItem.isTask && !hasGeminiKey && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="py-2 px-3 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold cursor-pointer"
                  >
                    Aktifkan AI
                  </button>
                )}
                {selectedItem.isTask && hasGeminiKey && (
                  <button
                    onClick={handleRunAiOnSelected}
                    disabled={busyAi}
                    title="Analisis ulang keterkaitan PDF/materi dengan Gemini AI"
                    className="py-2 px-3 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {busyAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    Cek Relasi AI
                  </button>
                )}
              </div>

              {aiMessage && (
                <div className="text-xs p-2.5 rounded-lg bg-violet-50 border border-violet-200 text-violet-800">
                  {aiMessage}
                </div>
              )}

              {/* Incoming (Materials needed for this item) */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Dibutuhkan untuk item ini ({incomingForSelected.length})
                </div>
                {incomingForSelected.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada sumber terhubung.</p>
                ) : (
                  <div className="space-y-2">
                    {incomingForSelected.map((rel) => {
                      const src = itemById.get(rel.sourceId);
                      if (!src) return null;
                      const meta = RELATION_META[rel.type];
                      return (
                        <div
                          key={rel.id}
                          className={`p-2.5 rounded-xl border text-xs space-y-1 ${rel.disabled ? 'opacity-45 bg-slate-50 border-slate-200' : 'bg-slate-50 border-slate-200'}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-slate-800 leading-tight">{src.title}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => onToggleRelation(rel)}
                                className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                              >
                                {rel.disabled ? 'Aktifkan' : 'Nonaktif'}
                              </button>
                              <button
                                onClick={() => onDeleteRelation(rel.id)}
                                aria-label={`Hapus relasi ${src.title}`}
                                className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Hapus relasi"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${meta.badge}`}>
                              {meta.label}
                            </span>
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-500">
                              {rel.origin === 'ai' ? 'AI' : rel.origin === 'manual' ? 'Manual' : rel.origin === 'explicit_link' ? 'Link Langsung' : 'Aturan Modul'}
                            </span>
                            {rel.pageHint && (
                              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                {rel.pageHint}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">{rel.reason}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Outgoing (Tasks that use this material) */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Digunakan untuk menjawab ({outgoingForSelected.length})
                </div>
                {outgoingForSelected.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada tugas lanjutan.</p>
                ) : (
                  <div className="space-y-1.5">
                    {outgoingForSelected.map((rel) => {
                      const tgt = itemById.get(rel.targetId);
                      if (!tgt) return null;
                      return (
                        <button
                          key={rel.id}
                          onClick={() => setSelectedId(tgt.id)}
                          className="w-full text-left p-2 rounded-lg border border-slate-200 hover:border-indigo-300 bg-white text-xs flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="font-medium text-slate-800 truncate">{tgt.title}</span>
                          <ArrowRight className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
