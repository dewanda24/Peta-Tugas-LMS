import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  ExternalLink,
  GitBranch,
  Search,
  Sparkles,
} from 'lucide-react';
import type { Course, ItemRelation, LmsItem, WorkStatus } from '../../types';
import { exportDeadlinesIcs, exportTasksCsv } from '../../lib/exporter';
import { CATEGORY_LABEL, CATEGORY_STYLE, RELATION_META, STATUS_META, formatDueDate, hasWorksheetTemplate, safeHttpUrl } from './uiHelpers';

interface TasksViewProps {
  course: Course;
  items: LmsItem[];
  relations: ItemRelation[];
  onOpenFocus: (item: LmsItem) => void;
  onUpdateStatus: (item: LmsItem, status: WorkStatus) => void;
}

export function TasksView({
  course,
  items,
  relations,
  onOpenFocus,
  onUpdateStatus,
}: TasksViewProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [topicFilter, setTopicFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'module' | 'due_asc' | 'status' | 'score_desc'>('module');

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const tasks = useMemo(() => items.filter((i) => i.isTask), [items]);
  const topics = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) {
      if (t.topicNumber !== undefined) set.add(`Topik ${t.topicNumber}`);
    }
    return Array.from(set).sort();
  }, [tasks]);

  const filtered = useMemo(() => {
    return tasks
      .filter((t) => {
        if (statusFilter === 'pending' && (t.status === 'submitted' || t.status === 'graded')) return false;
        if (statusFilter === 'done' && t.status !== 'submitted' && t.status !== 'graded') return false;
        if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
        if (topicFilter !== 'all' && `Topik ${t.topicNumber}` !== topicFilter) return false;
        if (query.trim()) {
          const q = query.toLowerCase();
          return (
            t.title.toLowerCase().includes(q) ||
            (t.plainText || '').toLowerCase().includes(q) ||
            (t.merdekaStage || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'due_asc') {
          if (!a.dueAt && !b.dueAt) return (a.topicNumber || 99) - (b.topicNumber || 99);
          if (!a.dueAt) return 1;
          if (!b.dueAt) return -1;
          return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
        }
        if (sortBy === 'status') {
          const order: Record<WorkStatus, number> = {
            missing: 0,
            not_started: 1,
            in_progress: 2,
            draft_ready: 3,
            submitted: 4,
            graded: 5,
          };
          return (order[a.status] ?? 9) - (order[b.status] ?? 9);
        }
        if (sortBy === 'score_desc') {
          return (b.score ?? -1) - (a.score ?? -1);
        }
        if ((a.topicNumber || 99) !== (b.topicNumber || 99)) {
          return (a.topicNumber || 99) - (b.topicNumber || 99);
        }
        return (a.itemPosition || 0) - (b.itemPosition || 0);
      });
  }, [tasks, statusFilter, categoryFilter, topicFilter, query, sortBy]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-wrap items-center gap-3 justify-between">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Cari tugas"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari tugas, studi kasus, refleksi, diskusi, LK..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'pending' | 'done')}
            className="text-xs px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="all">Semua Status</option>
            <option value="pending">Belum Selesai</option>
            <option value="done">Sudah Terkirim / Dinilai</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="text-xs px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="all">Semua Jenis</option>
            <option value="lk">LK</option>
            <option value="studi_kasus">Studi Kasus</option>
            <option value="diskusi">Diskusi</option>
            <option value="refleksi">Refleksi</option>
            <option value="aksi_nyata">Aksi Nyata</option>
            <option value="kuis">Kuis</option>
            <option value="tugas">Tugas Umum</option>
          </select>

          {topics.length > 0 && (
            <select
              aria-label="Filter topik"
              value={topicFilter}
              onChange={(e) => setTopicFilter(e.target.value)}
              className="text-xs px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="all">Semua Topik</option>
              {topics.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Urutkan tugas"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'module' | 'due_asc' | 'status' | 'score_desc')}
            className="text-xs px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="module">Urut: Topik & Modul</option>
            <option value="due_asc">Urut: Deadline Terdekat</option>
            <option value="status">Urut: Status</option>
            <option value="score_desc">Urut: Nilai Tertinggi</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => exportTasksCsv(course, items, relations)}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            onClick={() => exportDeadlinesIcs(items, course.name)}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Calendar className="w-3.5 h-3.5" /> .ICS
          </button>
        </div>
      </div>

      {/* Cards */}
      <div className="space-y-3">
        {filtered.map((task) => {
          const due = formatDueDate(task.dueAt);
          const incoming = relations.filter((r) => r.targetId === task.id && !r.disabled);
          const hasTpl = hasWorksheetTemplate(task, incoming);
          const showModuleContext =
            task.moduleName &&
            (!task.merdekaStage || task.merdekaStage === 'Pengantar / Umum');
          return (
            <div
              key={task.id}
              className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs hover:border-indigo-300 transition space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${CATEGORY_STYLE[task.category]}`}>
                      {CATEGORY_LABEL[task.category]}
                    </span>
                    {task.topicNumber !== undefined && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        Topik {task.topicNumber}
                      </span>
                    )}
                    {task.merdekaStage && task.merdekaStage !== 'Pengantar / Umum' && (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                        {task.merdekaStage}
                      </span>
                    )}
                    {showModuleContext && (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600 max-w-[220px] truncate">
                        {task.moduleName}
                      </span>
                    )}
                    {hasTpl ? (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Ada template / file
                      </span>
                    ) : incoming.length === 0 ? (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-50 text-slate-500 border border-slate-200">
                        {task.category === 'lk' ? 'Tanpa file LK' : 'Mandiri · Tanpa materi'}
                      </span>
                    ) : null}
                    {task.draftContent && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-violet-50 text-violet-700 inline-flex items-center gap-1">
                        <Sparkles className="w-2.5 h-2.5" /> Ada Draf
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{task.title}</h3>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span className={due.overdue ? 'text-rose-600 font-semibold' : due.urgent ? 'text-amber-600 font-semibold' : ''}>
                      Tenggat: {due.text}
                    </span>
                    {task.pointsPossible !== undefined && <span>Bobot: {task.pointsPossible} poin</span>}
                    {task.score !== null && task.score !== undefined && (
                      <span className="text-emerald-700 font-semibold">Nilai: {task.score}</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={task.status}
                    onChange={(e) => onUpdateStatus(task, e.target.value as WorkStatus)}
                    className={`text-xs font-semibold px-2.5 py-1.5 rounded-lg border cursor-pointer ${STATUS_META[task.status].badge}`}
                  >
                    {Object.entries(STATUS_META).map(([key, meta]) => (
                      <option key={key} value={key}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                  <a
                    href={safeHttpUrl(task.url)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Buka ${task.title} di LMS`}
                    title="Buka di LMS"
                    className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <button
                    onClick={() => onOpenFocus(task)}
                    className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition cursor-pointer"
                  >
                    Panduan & Kerjakan
                  </button>
                </div>
              </div>

              {/* Linked materials strip */}
              {incoming.length > 0 && (
                <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 inline-flex items-center gap-1 mr-1">
                    <GitBranch className="w-3 h-3 text-indigo-500" />
                    Materi untuk tugas ini:
                  </span>
                  {incoming.map((rel) => {
                    const src = itemById.get(rel.sourceId);
                    if (!src) return null;
                    const meta = RELATION_META[rel.type];
                    return (
                      <button
                        key={rel.id}
                        onClick={() => onOpenFocus(task)}
                        title={rel.reason}
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${meta.badge} hover:opacity-85 cursor-pointer`}
                      >
                        {src.title.length > 42 ? src.title.slice(0, 42) + '…' : src.title}
                        {rel.pageHint ? ` (${rel.pageHint})` : ''}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center text-sm text-slate-500">
            Tidak ada tugas yang cocok dengan filter saat ini.
          </div>
        )}
      </div>
    </div>
  );
}
