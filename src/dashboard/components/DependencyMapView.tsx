import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  GitBranch,
  Layers,
  LayoutGrid,
  Link2,
  ListTree,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Course, ItemRelation, LmsItem, RelationType } from '../../types';
import { MERDEKA_ORDER } from '../../lib/mapper';
import {
  CATEGORY_LABEL,
  CATEGORY_STYLE,
  RELATION_META,
  STATUS_META,
  formatDueDate,
  getEffectiveTopicNumber,
  getItemSubLabel,
  hasWorksheetTemplate,
  isTaskDone,
} from './uiHelpers';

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

const ALL_REL_TYPES: RelationType[] = ['wajib', 'studi_kasus', 'template', 'lanjutan', 'referensi'];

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
  const [viewMode, setViewMode] = useState<'graph' | 'lanes'>('lanes');
  const [selectedTopic, setSelectedTopic] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hideWeakRefs, setHideWeakRefs] = useState(true);
  const [enabledRelTypes, setEnabledRelTypes] = useState<Record<RelationType, boolean>>({
    wajib: true,
    studi_kasus: true,
    template: true,
    lanjutan: true,
    referensi: true,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [showAddLink, setShowAddLink] = useState(false);
  const [newSourceId, setNewSourceId] = useState('');
  const [newTargetId, setNewTargetId] = useState('');
  const [newType, setNewType] = useState<RelationType>('wajib');
  const [newReason, setNewReason] = useState('');
  const [busyAi, setBusyAi] = useState(false);
  const [busyAuto, setBusyAuto] = useState(false);
  const [aiMessage, setAiMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const inspectorRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [edges, setEdges] = useState<EdgeCoord[]>([]);
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 480 });

  const topics = useMemo(() => {
    const map = new Map<string, { label: string; order: number; count: number }>();
    for (const i of items) {
      if (i.kind === 'subheader') continue;
      const tNum = getEffectiveTopicNumber(i);
      if (tNum === undefined) continue;
      const key = `Topik ${tNum}`;
      const existing = map.get(key) || { label: key, order: tNum, count: 0 };
      existing.count++;
      map.set(key, existing);
    }
    return Array.from(map.values()).sort((a, b) => a.order - b.order);
  }, [items]);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (i.kind === 'subheader') return false;
      const tNum = getEffectiveTopicNumber(i);
      if (selectedTopic !== 'all' && `Topik ${tNum}` !== selectedTopic) return false;
      if (q) {
        const hay = `${i.title} ${i.moduleName || ''} ${i.merdekaStage || ''} ${i.fileName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedTopic, searchQuery]);

  const visibleIds = useMemo(() => new Set(visibleItems.map((i) => i.id)), [visibleItems]);

  // All non-disabled relations inside visible topic/search
  const allVisibleRelations = useMemo(
    () =>
      relations.filter(
        (r) => !r.disabled && visibleIds.has(r.sourceId) && visibleIds.has(r.targetId),
      ),
    [relations, visibleIds],
  );

  // Filtered relations shown as graph arrows (interactive legend + hideWeakRefs)
  const activeRelations = useMemo(() => {
    return allVisibleRelations.filter((r) => {
      if (!enabledRelTypes[r.type]) return false;
      // In unfocused graph mode, hide auto module_sequence "referensi" arrows to avoid spaghetti
      const focusNode = hoveredId || selectedId;
      if (viewMode === 'graph' && hideWeakRefs && !focusNode && r.type === 'referensi' && r.origin === 'module_sequence') {
        return false;
      }
      return true;
    });
  }, [allVisibleRelations, enabledRelTypes, hideWeakRefs, hoveredId, selectedId, viewMode]);

  // Quick badge counts per node (computed from all non-disabled relations in course)
  const degreeById = useMemo(() => {
    const deg = new Map<string, { inCount: number; outCount: number }>();
    for (const r of relations) {
      if (r.disabled) continue;
      const t = deg.get(r.targetId) || { inCount: 0, outCount: 0 };
      t.inCount++;
      deg.set(r.targetId, t);
      const s = deg.get(r.sourceId) || { inCount: 0, outCount: 0 };
      s.outCount++;
      deg.set(r.sourceId, s);
    }
    return deg;
  }, [relations]);

  const sortItems = (a: LmsItem, b: LmsItem) => {
    const ta = getEffectiveTopicNumber(a) ?? 99;
    const tb = getEffectiveTopicNumber(b) ?? 99;
    if (ta !== tb) return ta - tb;
    const sa = MERDEKA_ORDER[a.merdekaStage || 'Pengantar / Umum'];
    const sb = MERDEKA_ORDER[b.merdekaStage || 'Pengantar / Umum'];
    if (sa !== sb) return sa - sb;
    return (a.itemPosition || 0) - (b.itemPosition || 0);
  };

  const columns = useMemo(() => {
    const colSources = visibleItems.filter((i) => !i.isTask).sort(sortItems);
    const colTasks = visibleItems
      .filter(
        (i) =>
          i.isTask &&
          i.category !== 'aksi_nyata' &&
          i.merdekaStage !== 'Koneksi Antar Materi' &&
          i.merdekaStage !== 'Aksi Nyata' &&
          i.merdekaStage !== 'Evaluasi / Ujian',
      )
      .sort(sortItems);
    const colSynthesis = visibleItems
      .filter(
        (i) =>
          i.isTask &&
          (i.category === 'aksi_nyata' ||
            i.merdekaStage === 'Koneksi Antar Materi' ||
            i.merdekaStage === 'Aksi Nyata' ||
            i.merdekaStage === 'Evaluasi / Ujian'),
      )
      .sort(sortItems);

    return [
      { id: 'sources', title: '1. Materi Sumber', subtitle: 'PDF, bacaan, video, kasus', accent: 'bg-rose-500', items: colSources },
      { id: 'tasks', title: '2. Tugas, Kasus & Diskusi', subtitle: 'Aktivitas inti dikerjakan', accent: 'bg-indigo-500', items: colTasks },
      { id: 'synthesis', title: '3. Koneksi & Aksi Nyata', subtitle: 'Sintesis & evaluasi akhir', accent: 'bg-emerald-500', items: colSynthesis },
    ];
  }, [visibleItems]);

  // Task lanes for the clean "Alur Belajar" list view (zero spaghetti!)
  const taskLanes = useMemo(() => {
    const tasks = visibleItems.filter((i) => i.isTask).sort(sortItems);
    const groups = new Map<string, { label: string; subtitle?: string; tasks: LmsItem[] }>();
    for (const t of tasks) {
      const tNum = getEffectiveTopicNumber(t);
      const key = tNum !== undefined ? `Topik / Tahap ${tNum}` : t.moduleName || 'Umum';
      const existing = groups.get(key) || { label: key, subtitle: undefined, tasks: [] };
      existing.tasks.push(t);
      groups.set(key, existing);
    }
    return Array.from(groups.values()).map((g) => {
      const modNames = Array.from(new Set(g.tasks.map((t) => t.moduleName?.trim()).filter(Boolean)));
      return {
        ...g,
        subtitle: modNames.length === 1 && modNames[0] !== g.label ? modNames[0] : undefined,
      };
    });
  }, [visibleItems]);

  const unlinkedMaterials = useMemo(() => {
    return visibleItems
      .filter((i) => !i.isTask && (degreeById.get(i.id)?.outCount || 0) === 0)
      .sort(sortItems);
  }, [visibleItems, degreeById]);

  const focusNodeId = hoveredId || selectedId;

  const highlightedIds = useMemo(() => {
    const s = new Set<string>();
    if (!focusNodeId) return s;
    s.add(focusNodeId);
    for (const r of activeRelations) {
      if (r.sourceId === focusNodeId) s.add(r.targetId);
      if (r.targetId === focusNodeId) s.add(r.sourceId);
    }
    return s;
  }, [focusNodeId, activeRelations]);

  useEffect(() => {
    if (selectedId && !visibleIds.has(selectedId)) {
      setSelectedId(null);
    }
  }, [selectedTopic, visibleIds, selectedId]);

  useEffect(() => {
    if (viewMode !== 'graph') return;
    const computeEdges = () => {
      const container = canvasRef.current;
      if (!container) return;
      const cRect = container.getBoundingClientRect();
      setCanvasSize({
        w: Math.max(container.scrollWidth, 680),
        h: Math.max(container.scrollHeight, 360),
      });
      const next: EdgeCoord[] = [];
      for (const rel of activeRelations) {
        const sEl = nodeRefs.current[rel.sourceId];
        const tEl = nodeRefs.current[rel.targetId];
        if (!sEl || !tEl) continue;
        const sr = sEl.getBoundingClientRect();
        const tr = tEl.getBoundingClientRect();
        const x1 = sr.right - cRect.left;
        const y1 = sr.top - cRect.top + sr.height / 2;
        const sameColumn = Math.abs(sr.left - tr.left) < 40;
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
  }, [activeRelations, columns, selectedTopic, items, viewMode]);

  const selectedItem = selectedId ? itemById.get(selectedId) : undefined;
  const incomingForSelected = selectedId
    ? relations.filter((r) => r.targetId === selectedId)
    : [];
  const outgoingForSelected = selectedId
    ? relations.filter((r) => r.sourceId === selectedId)
    : [];

  const selectNode = (id: string | null) => {
    setSelectedId(id);
    setAiMessage(null);
    if (id && window.innerWidth < 1280) {
      setTimeout(() => {
        inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    }
  };

  const handleRunAiOnSelected = async () => {
    if (!selectedItem || !selectedItem.isTask) return;
    setBusyAi(true);
    setAiMessage(null);
    try {
      await onRunAiMap(selectedItem);
      setAiMessage({ ok: true, text: 'Analisis relasi AI selesai! Lihat alasan & rujukan halaman di bawah.' });
    } catch (err) {
      setAiMessage({ ok: false, text: err instanceof Error ? err.message : 'Gagal menjalankan AI.' });
    } finally {
      setBusyAi(false);
    }
  };

  const openAddLinkForm = (prefillSource?: string, prefillTarget?: string) => {
    setNewSourceId(prefillSource || '');
    setNewTargetId(prefillTarget || '');
    setNewReason('');
    setShowAddLink(true);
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

  const toggleRelType = (type: RelationType) => {
    setEnabledRelTypes((prev) => ({ ...prev, [type]: !prev[type] }));
  };

  const hiddenRefCount = allVisibleRelations.length - activeRelations.length;

  return (
    <div className="space-y-4">
      {/* Top Control Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-indigo-600" />
              Peta Keterkaitan Materi ↔ Tugas
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                {visibleItems.filter((i) => !i.isTask).length} materi · {visibleItems.filter((i) => i.isTask).length} tugas · {allVisibleRelations.length} relasi
              </span>
            </h2>
            <p className="text-[11px] text-slate-500">
              {viewMode === 'lanes'
                ? 'Mode Alur Belajar menampilkan sumber bacaan tepat di depan setiap tugas agar langsung terbaca.'
                : 'Arahkan kursor atau klik kotak mana saja untuk menyorot jalur keterkaitannya.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Switcher */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                aria-pressed={viewMode === 'lanes'}
                onClick={() => setViewMode('lanes')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  viewMode === 'lanes' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ListTree className="w-3.5 h-3.5" /> Alur Rapi
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'graph'}
                onClick={() => setViewMode('graph')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  viewMode === 'graph' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Graf Panah
              </button>
            </div>

            <button
              type="button"
              onClick={async () => {
                setBusyAuto(true);
                try {
                  await onRunAutoMap();
                } finally {
                  setBusyAuto(false);
                }
              }}
              disabled={busyAuto}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAuto ? 'animate-spin' : ''}`} />
              Petakan Ulang
            </button>

            <button
              type="button"
              onClick={() => {
                if (showAddLink) {
                  setShowAddLink(false);
                } else {
                  openAddLinkForm(
                    selectedItem && !selectedItem.isTask ? selectedItem.id : '',
                    selectedItem?.isTask ? selectedItem.id : '',
                  );
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Hubungkan
            </button>
          </div>
        </div>

        {/* Filter & Search Row */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Cari materi atau tugas di peta"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari PDF, kasus, tugas, atau LK..."
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Bersihkan pencarian"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              aria-pressed={selectedTopic === 'all'}
              onClick={() => setSelectedTopic('all')}
              className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer transition ${
                selectedTopic === 'all'
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Semua Topik
            </button>
            {topics.map((t) => (
              <button
                key={t.label}
                type="button"
                aria-pressed={selectedTopic === t.label}
                onClick={() => setSelectedTopic(t.label)}
                className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer transition ${
                  selectedTopic === t.label
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {t.label} <span className="opacity-70">({t.count})</span>
              </button>
            ))}
          </div>
        </div>

        {/* Interactive Legend Filter Chips */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="font-semibold text-slate-500 mr-0.5">Jenis relasi:</span>
          {ALL_REL_TYPES.map((k) => {
            const v = RELATION_META[k];
            const active = enabledRelTypes[k];
            return (
              <button
                key={k}
                type="button"
                aria-pressed={active}
                onClick={() => toggleRelType(k)}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium transition cursor-pointer ${
                  active ? `${v.badge}` : 'bg-slate-50 text-slate-400 border-slate-200 line-through opacity-70'
                }`}
              >
                <span className="w-2.5 h-0.5 rounded-full" style={{ backgroundColor: active ? v.stroke : '#cbd5e1' }} />
                {v.label}
              </button>
            );
          })}

          {viewMode === 'graph' && (
            <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideWeakRefs}
                onChange={(e) => setHideWeakRefs(e.target.checked)}
                className="rounded accent-indigo-600"
              />
              <span>Rapikan garis referensi otomatis</span>
              {hiddenRefCount > 0 && !focusNodeId && (
                <span className="text-[10px] text-slate-400">({hiddenRefCount} disembunyikan)</span>
              )}
            </label>
          )}
        </div>
      </div>

      {/* Add Manual Relation Form */}
      {showAddLink && (
        <form
          onSubmit={handleAddLink}
          className="bg-indigo-50/80 border border-indigo-200 rounded-2xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5" /> Hubungkan Materi → Tugas Secara Manual
            </div>
            <button
              type="button"
              aria-label="Tutup form hubungkan manual"
              onClick={() => setShowAddLink(false)}
              className="p-1 rounded-lg hover:bg-indigo-100 text-indigo-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] font-bold text-indigo-900">Sumber (PDF / Kasus / Tugas Awal)</label>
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
                {ALL_REL_TYPES.map((key) => (
                  <option key={key} value={key}>
                    {RELATION_META[key].label}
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
          </div>
        </form>
      )}

      {/* Main Content + Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-8 space-y-4">
          {viewMode === 'lanes' ? (
            /* === CLEAN FLOW LANES VIEW (Default, zero spaghetti!) === */
            <div className="space-y-4">
              {taskLanes.length === 0 ? (
                <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center text-sm text-slate-500">
                  Tidak ada tugas yang cocok dengan filter saat ini.
                </div>
              ) : (
                taskLanes.map((group) => (
                  <section
                    key={group.label}
                    className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                      <div className="min-w-0">
                        <h3 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          {group.label}
                        </h3>
                        {group.subtitle && (
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">{group.subtitle}</p>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        {group.tasks.filter(isTaskDone).length}/{group.tasks.length} selesai
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {group.tasks.map((task) => {
                        const incoming = activeRelations.filter((r) => r.targetId === task.id);
                        const hasTpl = hasWorksheetTemplate(task, incoming);
                        const subLabel = getItemSubLabel(task);
                        const isSelected = selectedId === task.id;
                        const st = STATUS_META[task.status];
                        const due = formatDueDate(task.dueAt);

                        return (
                          <div
                            key={task.id}
                            className={`rounded-xl border p-3 transition ${
                              isSelected
                                ? 'bg-indigo-50/70 border-indigo-400 ring-2 ring-indigo-100'
                                : 'bg-slate-50/60 border-slate-200 hover:border-indigo-300'
                            }`}
                          >
                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                              {/* Left: Linked Sources */}
                              <div className="lg:col-span-5 space-y-1.5">
                                {incoming.length === 0 ? (
                                  <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-500">
                                    <span className="truncate">
                                      {task.category === 'lk' && !hasTpl
                                        ? 'Mandiri · Tanpa file LK'
                                        : 'Tanpa materi acuan'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => openAddLinkForm('', task.id)}
                                      className="text-[10px] font-semibold text-indigo-600 hover:text-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      + Tautkan
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap gap-1.5">
                                    {incoming.map((rel) => {
                                      const src = itemById.get(rel.sourceId);
                                      if (!src) return null;
                                      const meta = RELATION_META[rel.type];
                                      return (
                                        <button
                                          key={rel.id}
                                          type="button"
                                          onClick={() => selectNode(src.id)}
                                          title={`${meta.label}: ${rel.reason}`}
                                          className={`text-left text-[11px] font-medium px-2.5 py-1 rounded-lg border transition cursor-pointer hover:shadow-xs ${
                                            selectedId === src.id
                                              ? 'bg-indigo-600 text-white border-indigo-600'
                                              : meta.badge
                                          }`}
                                        >
                                          <span className="line-clamp-1 max-w-[200px]">
                                            {src.title}
                                            {rel.pageHint ? ` · ${rel.pageHint}` : ''}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>

                              {/* Connector Arrow */}
                              <div className="hidden lg:flex lg:col-span-1 justify-center">
                                <div className="w-7 h-7 rounded-full bg-white border border-slate-200 flex items-center justify-center text-indigo-500 shadow-xs">
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </div>
                              </div>

                              {/* Right: Target Task */}
                              <div className="lg:col-span-6 flex items-center justify-between gap-2.5 bg-white border border-slate-200 rounded-xl p-2.5">
                                <button
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() => selectNode(isSelected ? null : task.id)}
                                  className="min-w-0 flex-1 text-left cursor-pointer space-y-1"
                                >
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${CATEGORY_STYLE[task.category]}`}>
                                      {CATEGORY_LABEL[task.category]}
                                    </span>
                                    <span className={`inline-flex items-center gap-1 text-[9px] font-semibold px-1.5 py-0.5 rounded border ${st.badge}`}>
                                      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                                      {st.label}
                                    </span>
                                    {hasTpl ? (
                                      <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                        Ada template
                                      </span>
                                    ) : task.category === 'lk' ? (
                                      <span className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-slate-50 text-slate-500 border border-slate-200">
                                        Tanpa file LK
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                                    {task.title}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
                                    {subLabel !== 'Umum' && (
                                      <span className="text-slate-500 truncate max-w-[200px]">{subLabel}</span>
                                    )}
                                    <span className={due.overdue && !isTaskDone(task) ? 'text-rose-600 font-semibold' : 'text-slate-400'}>
                                      {due.text}
                                    </span>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenFocus(task)}
                                  className="shrink-0 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  Kerjakan
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}

              {/* Unlinked Materials Tray */}
              {unlinkedMaterials.length > 0 && (
                <section className="bg-slate-50 border border-dashed border-slate-300 rounded-2xl p-4 space-y-2">
                  <div className="text-xs font-bold text-slate-700">
                    Materi Belum Terhubung ke Tugas ({unlinkedMaterials.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {unlinkedMaterials.map((mat) => (
                      <button
                        key={mat.id}
                        type="button"
                        onClick={() => selectNode(mat.id)}
                        className={`text-[11px] font-medium px-2.5 py-1 rounded-lg border bg-white hover:border-indigo-400 transition cursor-pointer ${
                          selectedId === mat.id ? 'border-indigo-500 ring-2 ring-indigo-200' : 'border-slate-200'
                        }`}
                      >
                        {mat.title}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : (
            /* === INTERACTIVE 3-COLUMN GRAPH VIEW === */
            <div
              className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs overflow-x-auto"
              style={{
                backgroundImage: 'radial-gradient(#e2e8f0 1px, transparent 1px)',
                backgroundSize: '18px 18px',
              }}
            >
              <div ref={canvasRef} className="relative min-w-[700px]">
                <svg
                  width={canvasSize.w}
                  height={canvasSize.h}
                  className="absolute inset-0 pointer-events-none z-0"
                >
                  <defs>
                    {ALL_REL_TYPES.map((k) => (
                      <marker
                        key={k}
                        id={`arrow-${k}`}
                        markerWidth="8"
                        markerHeight="8"
                        refX="6"
                        refY="3"
                        orient="auto"
                      >
                        <path d="M0,0 L0,6 L6,3 z" fill={RELATION_META[k].stroke} />
                      </marker>
                    ))}
                  </defs>
                  {edges.map(({ rel, x1, y1, x2, y2 }, edgeIdx) => {
                    const isActive =
                      !focusNodeId || rel.sourceId === focusNodeId || rel.targetId === focusNodeId;
                    const sameCol = Math.abs(x1 - x2) < 40;
                    const arcOffset = 26 + (edgeIdx % 5) * 14;
                    const d = sameCol
                      ? `M ${x1} ${y1} C ${x1 + arcOffset} ${y1}, ${x2 + arcOffset} ${y2}, ${x2} ${y2}`
                      : `M ${x1} ${y1} C ${x1 + (x2 - x1) * 0.5} ${y1}, ${x2 - (x2 - x1) * 0.5} ${y2}, ${x2} ${y2}`;
                    const stroke = RELATION_META[rel.type].stroke;
                    return (
                      <g key={rel.id} opacity={focusNodeId ? (isActive ? 1 : 0.08) : 0.6}>
                        {focusNodeId && isActive && (
                          <path d={d} fill="none" stroke="#ffffff" strokeWidth={5} />
                        )}
                        <path
                          d={d}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={focusNodeId && isActive ? 2.5 : 1.5}
                          strokeDasharray={rel.type === 'referensi' ? '4 4' : undefined}
                          markerEnd={`url(#arrow-${rel.type})`}
                        />
                      </g>
                    );
                  })}
                </svg>

                <div className="relative z-10 grid grid-cols-3 gap-12">
                  {columns.map((col) => (
                    <div key={col.id} className="space-y-2.5">
                      <div className="bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl px-3 py-2 flex items-center justify-between shadow-xs">
                        <div>
                          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${col.accent}`} />
                            {col.title}
                          </div>
                          <div className="text-[10px] text-slate-400">{col.subtitle}</div>
                        </div>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                          {col.items.length}
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {col.items.map((item) => {
                          const isSelected = selectedId === item.id;
                          const isDimmed = focusNodeId !== null && !highlightedIds.has(item.id);
                          const st = STATUS_META[item.status];
                          const deg = degreeById.get(item.id) || { inCount: 0, outCount: 0 };

                          return (
                            <button
                              key={item.id}
                              ref={(el) => {
                                nodeRefs.current[item.id] = el;
                              }}
                              type="button"
                              aria-pressed={isSelected}
                              onMouseEnter={() => setHoveredId(item.id)}
                              onMouseLeave={() => setHoveredId(null)}
                              onClick={() => selectNode(isSelected ? null : item.id)}
                              className={`w-full text-left rounded-xl border p-2.5 transition shadow-xs cursor-pointer ${
                                isSelected
                                  ? 'bg-indigo-50 border-indigo-500 ring-2 ring-indigo-200'
                                  : 'bg-white border-slate-200 hover:border-indigo-400 hover:shadow-sm'
                              } ${isDimmed ? 'opacity-25' : 'opacity-100'}`}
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
                              <div className="text-[11px] font-semibold text-slate-900 leading-snug line-clamp-2">
                                {item.title}
                              </div>
                              <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px] text-slate-400">
                                <span className="truncate">
                                  {getItemSubLabel(item)}
                                </span>
                                <span className="inline-flex items-center gap-1 shrink-0">
                                  {deg.inCount > 0 && (
                                    <span className="px-1 rounded bg-slate-100 text-slate-600 font-semibold">
                                      ←{deg.inCount}
                                    </span>
                                  )}
                                  {deg.outCount > 0 && (
                                    <span className="px-1 rounded bg-indigo-50 text-indigo-700 font-semibold">
                                      →{deg.outCount}
                                    </span>
                                  )}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                        {col.items.length === 0 && (
                          <div className="text-[11px] text-slate-400 bg-white/80 border border-dashed border-slate-200 rounded-xl p-4 text-center">
                            Kosong pada filter ini
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Inspector Panel */}
        <div
          ref={inspectorRef}
          className="xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-4 sticky top-4"
        >
          {!selectedItem ? (
            <div className="py-10 text-center space-y-2.5 text-slate-500">
              <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-500 flex items-center justify-center mx-auto">
                <Link2 className="w-5 h-5" />
              </div>
              <div className="text-sm font-bold text-slate-800">Detail Keterkaitan</div>
              <p className="text-xs leading-relaxed max-w-xs mx-auto">
                Pilih materi (PDF / Studi Kasus) atau tugas (Tugas / Diskusi / Refleksi / LK) untuk melihat alasan relasi, rujukan halaman, atau analisis AI.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${CATEGORY_STYLE[selectedItem.category]}`}>
                      {CATEGORY_LABEL[selectedItem.category]}
                    </span>
                    {(() => {
                      const tNum = getEffectiveTopicNumber(selectedItem);
                      return tNum !== undefined ? (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                          Topik / Tahap {tNum}
                        </span>
                      ) : null;
                    })()}
                    {selectedItem.merdekaStage && selectedItem.merdekaStage !== 'Pengantar / Umum' && (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                        {selectedItem.merdekaStage}
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 leading-snug">{selectedItem.title}</h3>
                  {selectedItem.moduleName && (
                    <p className="text-[11px] text-slate-500">{selectedItem.moduleName}</p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Tutup panel detail"
                  onClick={() => selectNode(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {selectedItem.isTask && (
                  <button
                    type="button"
                    onClick={() => onOpenFocus(selectedItem)}
                    className="flex-1 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Panduan & Kerjakan
                  </button>
                )}
                {selectedItem.isTask && !hasGeminiKey && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold cursor-pointer"
                  >
                    Aktifkan AI
                  </button>
                )}
                {selectedItem.isTask && hasGeminiKey && (
                  <button
                    type="button"
                    onClick={handleRunAiOnSelected}
                    disabled={busyAi}
                    title="Analisis ulang keterkaitan PDF/materi dengan Gemini AI"
                    className="py-2 px-3 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {busyAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    Cek Relasi AI
                  </button>
                )}
              </div>

              {aiMessage && (
                <div
                  className={`text-xs p-2.5 rounded-xl border ${
                    aiMessage.ok
                      ? 'bg-violet-50 border-violet-200 text-violet-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {aiMessage.text}
                </div>
              )}

              {/* Incoming sources */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <ArrowLeft className="w-3 h-3" /> Sumber untuk item ini ({incomingForSelected.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => openAddLinkForm('', selectedItem.id)}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                  >
                    + Tambah
                  </button>
                </div>
                {incomingForSelected.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada sumber terhubung.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                    {incomingForSelected.map((rel) => {
                      const src = itemById.get(rel.sourceId);
                      if (!src) return null;
                      const meta = RELATION_META[rel.type];
                      return (
                        <div
                          key={rel.id}
                          className={`p-2.5 rounded-xl border text-xs space-y-1.5 ${
                            rel.disabled ? 'opacity-45 bg-slate-50 border-slate-200' : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => selectNode(src.id)}
                              className="font-semibold text-slate-900 hover:text-indigo-700 text-left leading-tight cursor-pointer"
                            >
                              {src.title}
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => onToggleRelation(rel)}
                                className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                              >
                                {rel.disabled ? 'Aktifkan' : 'Off'}
                              </button>
                              <button
                                type="button"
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

              {/* Outgoing tasks */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <ArrowRight className="w-3 h-3" /> Dipakai untuk menjawab ({outgoingForSelected.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => openAddLinkForm(selectedItem.id, '')}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                  >
                    + Tambah
                  </button>
                </div>
                {outgoingForSelected.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada tugas lanjutan.</p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                    {outgoingForSelected.map((rel) => {
                      const tgt = itemById.get(rel.targetId);
                      if (!tgt) return null;
                      return (
                        <button
                          key={rel.id}
                          type="button"
                          onClick={() => selectNode(tgt.id)}
                          className="w-full text-left p-2 rounded-xl border border-slate-200 hover:border-indigo-300 bg-white text-xs flex items-center justify-between gap-2 cursor-pointer"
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
