import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  GitBranch,
  ListTodo,
  Sparkles,
} from 'lucide-react';
import type { Course, ItemRelation, LmsItem } from '../../types';
import { CATEGORY_LABEL, CATEGORY_STYLE, STATUS_META, formatDueDate, isTaskDone } from './uiHelpers';

interface OverviewViewProps {
  course: Course;
  items: LmsItem[];
  relations: ItemRelation[];
  hasGeminiKey: boolean;
  onOpenFocus: (item: LmsItem) => void;
  onNavigate: (tab: 'map' | 'tasks' | 'vault' | 'settings') => void;
}

export function OverviewView({
  course,
  items,
  relations,
  hasGeminiKey,
  onOpenFocus,
  onNavigate,
}: OverviewViewProps) {
  const tasks = items.filter((i) => i.isTask);
  const materials = items.filter((i) => !i.isTask && i.kind !== 'subheader');
  const activeRels = relations.filter((r) => !r.disabled);

  const doneCount = tasks.filter(isTaskDone).length;
  const draftReadyCount = tasks.filter((t) => t.status === 'draft_ready').length;
  const progressPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

  const upcomingTasks = [...tasks]
    .filter((t) => !isTaskDone(t))
    .sort((a, b) => {
      if (!a.dueAt && !b.dueAt) return (a.topicNumber || 99) - (b.topicNumber || 99);
      if (!a.dueAt) return 1;
      if (!b.dueAt) return -1;
      return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
    })
    .slice(0, 6);

  const extractedCount = materials.filter((m) => (m.plainText || '').length > 40).length;

  // Group progress by Topic / Module
  const topicGroups = new Map<string, { label: string; total: number; done: number; relCount: number }>();
  for (const t of tasks) {
    const key = t.topicNumber !== undefined ? `Topik ${t.topicNumber}` : t.moduleName || 'Umum';
    const g = topicGroups.get(key) || { label: key, total: 0, done: 0, relCount: 0 };
    g.total++;
    if (isTaskDone(t)) g.done++;
    g.relCount += activeRels.filter((r) => r.targetId === t.id).length;
    topicGroups.set(key, g);
  }

  return (
    <div className="space-y-6">
      {/* Header banner */}
      <div className="bg-gradient-to-br from-indigo-600 via-indigo-700 to-blue-700 rounded-2xl p-6 text-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider bg-white/15 px-2.5 py-1 rounded-full">
              {course.source === 'demo' ? 'Data Demo' : course.source === 'canvas_api' ? 'Canvas API' : 'DOM Fallback'}
              {course.term ? ` · ${course.term}` : ''}
            </div>
            <h2 className="text-xl font-bold leading-snug">{course.name}</h2>
            <p className="text-indigo-100 text-sm">
              {tasks.length} aktivitas/tugas terdeteksi · {materials.length} materi/PDF/studi kasus · {activeRels.length} relasi keterkaitan siap digunakan.
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="text-3xl font-extrabold">{progressPct}%</div>
            <div className="text-xs text-indigo-100">
              {doneCount} dari {tasks.length} tugas selesai
            </div>
          </div>
        </div>
        <div className="mt-4 h-2.5 bg-white/20 rounded-full overflow-hidden">
          <div
            className="h-full bg-emerald-300 rounded-full transition-all duration-500"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Belum Selesai</span>
            <ListTodo className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5">{tasks.length - doneCount}</div>
          <div className="text-xs text-slate-500 mt-1">{draftReadyCount} draf siap direview</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Keterkaitan Materi</span>
            <GitBranch className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold text-indigo-700 mt-1.5">{activeRels.length}</div>
          <button
            onClick={() => onNavigate('map')}
            className="text-xs text-indigo-600 hover:underline mt-1 inline-flex items-center gap-1 cursor-pointer"
          >
            Buka peta alur <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Teks Materi Terindeks</span>
            <BookOpen className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5">
            {extractedCount}/{materials.length}
          </div>
          <button
            onClick={() => onNavigate('vault')}
            className="text-xs text-emerald-600 hover:underline mt-1 inline-flex items-center gap-1 cursor-pointer"
          >
            Kelola PDF & pencarian <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Mode AI Gemini</span>
            <Sparkles className={`w-4 h-4 ${hasGeminiKey ? 'text-violet-600' : 'text-slate-400'}`} />
          </div>
          <div className="text-lg font-bold text-slate-900 mt-1.5">
            {hasGeminiKey ? 'Aktif' : 'Belum Diatur'}
          </div>
          <button
            onClick={() => onNavigate('settings')}
            className="text-xs text-violet-600 hover:underline mt-1 inline-flex items-center gap-1 cursor-pointer"
          >
            {hasGeminiKey ? 'Atur model & gaya draf' : 'Masukkan API Key'} <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Main 2-column content */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-600" />
              Prioritas Pengerjaan Berikutnya
            </h3>
            <button
              onClick={() => onNavigate('tasks')}
              className="text-xs font-medium text-indigo-600 hover:underline cursor-pointer"
            >
              Lihat semua tugas
            </button>
          </div>

          {upcomingTasks.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-500" />
              Semua tugas pada kursus ini sudah selesai!
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {upcomingTasks.map((task) => {
                const due = formatDueDate(task.dueAt);
                const linkedCount = activeRels.filter((r) => r.targetId === task.id).length;
                const st = STATUS_META[task.status];
                return (
                  <div
                    key={task.id}
                    className="py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${CATEGORY_STYLE[task.category]}`}>
                          {CATEGORY_LABEL[task.category]}
                        </span>
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${st.badge}`}>
                          {st.label}
                        </span>
                        {linkedCount > 0 && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100">
                            {linkedCount} sumber terkait
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-semibold text-slate-800 truncate">{task.title}</div>
                      <div className={`text-xs flex items-center gap-1 ${due.overdue ? 'text-rose-600 font-medium' : due.urgent ? 'text-amber-600 font-medium' : 'text-slate-500'}`}>
                        {due.urgent && <AlertTriangle className="w-3.5 h-3.5" />}
                        {due.text}
                        {task.merdekaStage ? ` · ${task.merdekaStage}` : ''}
                      </div>
                    </div>
                    <button
                      onClick={() => onOpenFocus(task)}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition cursor-pointer"
                    >
                      Kerjakan
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Topic progress */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Progres per Topik / Modul</h3>
          <div className="space-y-3">
            {Array.from(topicGroups.values()).map((g) => {
              const pct = g.total ? Math.round((g.done / g.total) * 100) : 0;
              return (
                <div key={g.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 truncate pr-2">{g.label}</span>
                    <span className="text-slate-500 shrink-0">
                      {g.done}/{g.total} · {g.relCount} relasi
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 rounded-full transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {topicGroups.size === 0 && (
              <p className="text-xs text-slate-500">Belum ada pengelompokan topik.</p>
            )}
          </div>
          {!hasGeminiKey && (
            <div className="bg-violet-50 border border-violet-200 rounded-xl p-3 text-xs text-violet-900 space-y-1.5">
              <div className="font-bold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Aktifkan Analisis AI Gemini
              </div>
              <p className="text-violet-800 leading-relaxed">
                Tambahkan Gemini API key milik Anda di Pengaturan agar sistem bisa mencocokkan isi PDF ke butir LK, menyusun cara pengerjaan detail, dan membuat draf jawaban.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
