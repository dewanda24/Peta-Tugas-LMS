import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  GraduationCap,
  Layers,
  ListTodo,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Course, LmsItem } from '../../types';
import { CATEGORY_LABEL, CATEGORY_STYLE, STATUS_META, formatDueDate, isTaskDone } from './uiHelpers';

interface AllCoursesViewProps {
  courses: Course[];
  items: LmsItem[];
  onSelectCourse: (courseId: string) => void;
  onOpenFocus: (item: LmsItem) => void;
  onDeleteCourse: (courseId: string) => Promise<void>;
}

export function AllCoursesView({
  courses,
  items,
  onSelectCourse,
  onOpenFocus,
  onDeleteCourse,
}: AllCoursesViewProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const courseById = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const stats = useMemo(() => {
    const allTasks = items.filter((i) => i.isTask);
    const pending = allTasks.filter((t) => !isTaskDone(t));
    const urgent = pending.filter((t) => t.dueAt && formatDueDate(t.dueAt).urgent);
    const drafts = allTasks.filter((t) => t.status === 'draft_ready' || Boolean(t.draftContent?.trim()));
    return {
      courses: courses.length,
      totalPending: pending.length,
      urgentCount: urgent.length,
      draftCount: drafts.length,
      upcoming: [...pending]
        .sort((a, b) => {
          if (!a.dueAt && !b.dueAt) return a.courseId.localeCompare(b.courseId);
          if (!a.dueAt) return 1;
          if (!b.dueAt) return -1;
          return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
        })
        .slice(0, 12),
    };
  }, [courses, items]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-gradient-to-br from-slate-800 via-indigo-900 to-blue-800 rounded-2xl p-6 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider bg-white/15 px-2.5 py-1 rounded-full">
              <Layers className="w-3.5 h-3.5" /> Ringkasan Lintas Kursus
            </div>
            <h2 className="text-xl font-bold">Semua Kursus & Tenggat Terdekat</h2>
            <p className="text-indigo-100 text-xs">
              Pantau prioritas minggu ini dari seluruh mata kuliah & diklat Ruang GTK Anda dalam satu layar.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="bg-white/10 rounded-xl px-4 py-2.5">
              <div className="text-xl font-extrabold">{stats.courses}</div>
              <div className="text-[10px] text-indigo-100">Kursus</div>
            </div>
            <div className="bg-white/10 rounded-xl px-4 py-2.5">
              <div className="text-xl font-extrabold text-amber-200">{stats.totalPending}</div>
              <div className="text-[10px] text-indigo-100">Belum Selesai</div>
            </div>
            <div className="bg-white/10 rounded-xl px-4 py-2.5">
              <div className="text-xl font-extrabold text-rose-200">{stats.urgentCount}</div>
              <div className="text-[10px] text-indigo-100">Mendesak / Lewat</div>
            </div>
            <div className="bg-white/10 rounded-xl px-4 py-2.5">
              <div className="text-xl font-extrabold text-violet-200">{stats.draftCount}</div>
              <div className="text-[10px] text-indigo-100">Ada Draf</div>
            </div>
          </div>
        </div>
      </div>

      {/* Course cards grid */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <GraduationCap className="w-4 h-4 text-indigo-600" />
          Daftar Kursus Tersimpan ({courses.length})
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {courses.map((course) => {
            const cTasks = items.filter((i) => i.courseId === course.id && i.isTask);
            const cDone = cTasks.filter(isTaskDone).length;
            const cPending = cTasks.length - cDone;
            const pct = cTasks.length ? Math.round((cDone / cTasks.length) * 100) : 0;
            const confirming = confirmDeleteId === course.id;

            return (
              <div
                key={course.id}
                className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col gap-3 hover:border-indigo-300 transition"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      {course.source === 'demo' ? 'Demo' : course.source === 'canvas_api' ? 'Canvas API' : 'DOM Fallback'}
                    </span>
                    <span className="text-xs font-extrabold text-indigo-700">{pct}%</span>
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 leading-snug line-clamp-2">{course.name}</h4>
                  <div className="text-[11px] text-slate-500">
                    {cDone}/{cTasks.length} selesai · {cPending} tersisa
                  </div>
                </div>

                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${pct === 100 ? 'bg-emerald-500' : 'bg-indigo-600'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="mt-auto pt-1 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectCourse(course.id)}
                    className="flex-1 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    Buka Kursus <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  {!confirming ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(course.id)}
                      aria-label={`Hapus kursus ${course.name}`}
                      title="Hapus kursus dari penyimpanan lokal"
                      className="p-2 rounded-lg border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteCourse(course.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                      >
                        Hapus
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-1.5 py-1.5 text-[10px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Unified upcoming deadlines */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-600" />
            Prioritas Tugas Terdekat Lintas Semua Kursus
          </h3>
          <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
            <ListTodo className="w-3.5 h-3.5" /> {stats.totalPending} belum selesai
          </span>
        </div>

        {stats.upcoming.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-500" />
            Semua tugas di seluruh kursus sudah selesai!
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {stats.upcoming.map((task) => {
              const c = courseById.get(task.courseId);
              const due = formatDueDate(task.dueAt);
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
                      <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${STATUS_META[task.status].badge}`}>
                        {STATUS_META[task.status].label}
                      </span>
                      {c && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 truncate max-w-[220px]">
                          {c.code || c.name}
                        </span>
                      )}
                      {task.draftContent && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 inline-flex items-center gap-0.5">
                          <Sparkles className="w-2.5 h-2.5" /> Draf
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-slate-800 truncate">{task.title}</div>
                    <div
                      className={`text-xs flex items-center gap-1 ${
                        due.overdue
                          ? 'text-rose-600 font-medium'
                          : due.urgent
                            ? 'text-amber-600 font-medium'
                            : 'text-slate-500'
                      }`}
                    >
                      {due.urgent && <AlertTriangle className="w-3.5 h-3.5" />}
                      {due.text}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenFocus(task)}
                    className="shrink-0 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Kerjakan
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
