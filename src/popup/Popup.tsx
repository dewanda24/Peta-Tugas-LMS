import React, { useEffect, useState } from 'react';
import { ExternalLink, GitBranch, RefreshCw, CheckCircle2, AlertCircle, Clock } from 'lucide-react';
import { getAllCourses, getAllItems, getAllRelations } from '../db/store';
import { loadCachedUpdateInfo } from '../lib/updater';
import type { SyncReport, UpdateInfo } from '../types';

export function Popup() {
  const [courseCount, setCourseCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [relationCount, setRelationCount] = useState(0);
  const [urgentTitle, setUrgentTitle] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [report, setReport] = useState<SyncReport | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);

  const loadStats = async () => {
    const [courses, items, relations, upd] = await Promise.all([
      getAllCourses(),
      getAllItems(),
      getAllRelations(),
      loadCachedUpdateInfo(),
    ]);
    setUpdateInfo(upd?.hasUpdate ? upd : null);
    setCourseCount(courses.length);
    setRelationCount(relations.filter((r) => !r.disabled).length);
    const pending = items
      .filter((i) => i.isTask && i.status !== 'submitted' && i.status !== 'graded')
      .sort((a, b) => {
        if (!a.dueAt && !b.dueAt) return 0;
        if (!a.dueAt) return 1;
        if (!b.dueAt) return -1;
        return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
      });
    setPendingCount(pending.length);
    setUrgentTitle(pending[0]?.title || null);
  };

  useEffect(() => {
    loadStats();
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    setReport(null);
    try {
      const res = (await chrome.runtime.sendMessage({ type: 'SYNC_FROM_POPUP' })) as SyncReport;
      setReport(res);
      await loadStats();
    } catch (err) {
      setReport({
        ok: false,
        source: 'canvas_api',
        coursesSynced: 0,
        itemsSynced: 0,
        relationsCreated: 0,
        warnings: [err instanceof Error ? err.message : 'Gagal sinkronisasi.'],
        syncedAt: new Date().toISOString(),
      });
    } finally {
      setSyncing(false);
    }
  };

  const openDashboard = (hash = '') => {
    chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD', hash });
    window.close();
  };

  return (
    <div className="p-4 bg-slate-50 text-slate-900 space-y-3">
      <div className="flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-sm">
          <GitBranch className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-sm font-bold leading-tight">Peta Tugas LMS</h1>
          <p className="text-[11px] text-slate-500">Ruang GTK Study Copilot</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="bg-white border border-slate-200 rounded-lg p-2 text-center">
          <div className="text-base font-bold text-slate-900">{courseCount}</div>
          <div className="text-[10px] text-slate-500">Kursus</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-2 text-center">
          <div className="text-base font-bold text-amber-600">{pendingCount}</div>
          <div className="text-[10px] text-slate-500">Belum Selesai</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-2 text-center">
          <div className="text-base font-bold text-indigo-600">{relationCount}</div>
          <div className="text-[10px] text-slate-500">Relasi</div>
        </div>
      </div>

      {updateInfo && (
        <div className="bg-indigo-600 text-white rounded-lg px-2.5 py-2 text-[11px] flex items-center justify-between gap-2">
          <span className="font-semibold">Update v{updateInfo.latestVersion} tersedia!</span>
          <button
            onClick={() => openDashboard('')}
            className="underline font-bold cursor-pointer shrink-0"
          >
            Lihat
          </button>
        </div>
      )}

      {urgentTitle && (
        <div className="bg-indigo-50 border border-indigo-100 rounded-lg p-2.5 flex items-start gap-2">
          <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-[10px] font-semibold text-indigo-700 uppercase">Prioritas Berikutnya</div>
            <div className="text-xs font-medium text-slate-800 truncate">{urgentTitle}</div>
          </div>
        </div>
      )}

      {report && (
        <div
          className={`rounded-lg p-2.5 text-xs border flex items-start gap-2 ${
            report.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {report.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div>
            {report.ok
              ? `Sync OK: ${report.coursesSynced} kursus, ${report.itemsSynced} item, ${report.relationsCreated} relasi.`
              : (Array.isArray(report.warnings) && report.warnings[0]) ||
                (report as unknown as { error?: string })?.error ||
                'Gagal sinkronisasi.'}
            {report.ok && report.diff && (
              report.diff.addedTasks.length > 0 ||
              report.diff.dueChanged.length > 0 ||
              report.diff.newlyCompleted.length > 0
            ) && (
              <div className="mt-1 text-[11px] font-medium">
                {report.diff.addedTasks.length > 0 ? `+${report.diff.addedTasks.length} tugas baru · ` : ''}
                {report.diff.dueChanged.length > 0 ? `${report.diff.dueChanged.length} tenggat berubah · ` : ''}
                {report.diff.newlyCompleted.length > 0 ? `${report.diff.newlyCompleted.length} baru selesai` : ''}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="space-y-2 pt-1">
        <button
          onClick={() => openDashboard('')}
          className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Buka Dashboard & Peta Materi
        </button>
        <button
          onClick={handleSync}
          disabled={syncing}
          className="w-full py-2 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Menyinkronkan LMS...' : 'Sync dari Tab LMS Aktif'}
        </button>
      </div>

      <p className="text-[10px] text-slate-400 text-center">
        100% lokal di browser · Tidak menyimpan password akun belajar.id
      </p>
    </div>
  );
}
