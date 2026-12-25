import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  GitBranch,
  Layers,
  LayoutDashboard,
  ListTodo,
  RefreshCw,
  Settings,
  Sparkles,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  deleteCourse,
  deleteRelation,
  getAllCourses,
  getAllItems,
  getAllRelations,
  getAllWorkGuides,
  getItemById,
  loadAssetTracking,
  loadSettings,
  mergeAutoRelations,
  mergeSyncedItems,
  putCourses,
  putItem,
  putRelation,
  putWorkGuide,
  saveAssetTracking,
  saveSettings,
} from '../db/store';
import { buildAutoRelations } from '../lib/mapper';
import { analyzeRelationsWithAI } from '../lib/gemini';
import { collectDownloadTargets, indexPdfsBatch } from '../lib/downloader';
import { checkForExtensionUpdate } from '../lib/updater';
import { buildDemoDataset } from '../lib/sampleData';
import type {
  AppSettings,
  Course,
  ItemRelation,
  LmsItem,
  RelationType,
  SyncReport,
  UpdateInfo,
  WorkGuide,
  WorkStatus,
} from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { OverviewView } from './components/OverviewView';
import { AllCoursesView } from './components/AllCoursesView';
import { DependencyMapView } from './components/DependencyMapView';
import { TasksView } from './components/TasksView';
import { VaultView } from './components/VaultView';
import { SettingsView } from './components/SettingsView';
import { FocusModal } from './components/FocusModal';
import { safeHttpUrl } from './components/uiHelpers';

type NavTab = 'all_courses' | 'overview' | 'map' | 'tasks' | 'vault' | 'settings';

export function App() {
  const [tab, setTab] = useState<NavTab>('overview');
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [items, setItems] = useState<LmsItem[]>([]);
  const [relations, setRelations] = useState<ItemRelation[]>([]);
  const [guides, setGuides] = useState<Record<string, WorkGuide>>({});
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncToast, setSyncToast] = useState<SyncReport | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const reloadAll = useCallback(async () => {
    const [cs, is, rs, gs, st] = await Promise.all([
      getAllCourses(),
      getAllItems(),
      getAllRelations(),
      getAllWorkGuides(),
      loadSettings(),
    ]);
    setCourses(cs);
    setItems(is);
    setRelations(rs);
    setGuides(Object.fromEntries(gs.map((g) => [g.itemId, g])));
    setSettings(st);
    setSelectedCourseId((prev) => {
      if (prev && cs.some((c) => c.id === prev)) return prev;
      return cs[0]?.id || '';
    });
    setLoaded(true);
  }, []);

  useEffect(() => {
    reloadAll();
  }, [reloadAll]);

  useEffect(() => {
    if (!loaded || !settings.enableUpdateCheck) return;
    checkForExtensionUpdate(settings.updateManifestUrl, false)
      .then((info) => {
        if (info.hasUpdate) setUpdateInfo(info);
      })
      .catch(() => {});
  }, [loaded, settings.enableUpdateCheck, settings.updateManifestUrl]);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) || courses[0],
    [courses, selectedCourseId],
  );
  const courseItems = useMemo(
    () => (activeCourse ? items.filter((i) => i.courseId === activeCourse.id) : []),
    [items, activeCourse],
  );
  const courseRelations = useMemo(
    () => (activeCourse ? relations.filter((r) => r.courseId === activeCourse.id) : []),
    [relations, activeCourse],
  );
  const focusTask = useMemo(
    () => (focusTaskId ? items.find((i) => i.id === focusTaskId) : undefined),
    [items, focusTaskId],
  );
  const focusCourseItems = useMemo(
    () => (focusTask ? items.filter((i) => i.courseId === focusTask.courseId) : courseItems),
    [items, focusTask, courseItems],
  );
  const focusCourseRelations = useMemo(
    () => (focusTask ? relations.filter((r) => r.courseId === focusTask.courseId) : courseRelations),
    [relations, focusTask, courseRelations],
  );

  const handleSync = async () => {
    setSyncing(true);
    setSyncToast(null);
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        const raw = (await chrome.runtime.sendMessage({ type: 'SYNC_FROM_DASHBOARD' })) as Partial<SyncReport> & { error?: string };
        const res: SyncReport = {
          ok: Boolean(raw?.ok),
          source: raw?.source || 'canvas_api',
          coursesSynced: raw?.coursesSynced || 0,
          itemsSynced: raw?.itemsSynced || 0,
          relationsCreated: raw?.relationsCreated || 0,
          warnings: Array.isArray(raw?.warnings)
            ? raw.warnings
            : raw?.error
              ? [raw.error]
              : [],
          diff: raw?.diff,
          syncedAt: raw?.syncedAt || new Date().toISOString(),
        };
        setSyncToast(res);
        if (res.ok) {
          await reloadAll();
          if (settings.autoExtractPdfText) {
            const [freshItems, tracking] = await Promise.all([getAllItems(), loadAssetTracking()]);
            const targets = collectDownloadTargets(freshItems, 'pdf', 'all', tracking);
            if (targets.length > 0) {
              const nextTracking = {
                downloadedKeys: { ...tracking.downloadedKeys },
                indexedKeys: { ...tracking.indexedKeys },
              };
              const idxRes = await indexPdfsBatch(
                targets,
                settings.maxPdfPagesToExtract,
                true,
                () => {},
                async (target, text, entry) => {
                  nextTracking.indexedKeys[target.key] = entry;
                  await saveAssetTracking(nextTracking);
                  if (entry.status !== 'ok' || !target.sourceItem) return;
                  const latest = (await getItemById(target.sourceItem.id)) || target.sourceItem;
                  const marker = `[Lampiran PDF: ${target.title}]`;
                  const nextText =
                    latest.kind === 'file'
                      ? text
                      : latest.plainText?.includes(marker)
                        ? latest.plainText
                        : `${latest.plainText ? latest.plainText + '\n\n---\n' : ''}${marker}\n${text}`;
                  await putItem({
                    ...latest,
                    plainText: nextText,
                    extractedSource: 'pdf_canvas',
                    extractedPages: entry.pages,
                    updatedAt: new Date().toISOString(),
                  });
                },
              );
              await reloadAll();
              if (idxRes.indexed > 0 || idxRes.scannedCount > 0) {
                setSyncToast({
                  ...res,
                  warnings: [
                    ...res.warnings,
                    `Auto-indeks PDF selesai: ${idxRes.indexed} terindeks${idxRes.scannedCount > 0 ? `, ${idxRes.scannedCount} hasil scan gambar (tanpa teks)` : ''}.`,
                  ],
                });
              }
            }
          }
        }
      } else {
        setSyncToast({
          ok: false,
          source: 'canvas_api',
          coursesSynced: 0,
          itemsSynced: 0,
          relationsCreated: 0,
          warnings: ['Buka dashboard ini dari Chrome Extension untuk melakukan sync langsung dari tab LMS.'],
          syncedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      setSyncToast({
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

  const handleLoadDemo = async () => {
    const demo = buildDemoDataset();
    await putCourses([demo.course]);
    await mergeSyncedItems(demo.items);
    await mergeAutoRelations(demo.course.id, demo.relations);
    await reloadAll();
    setSelectedCourseId(demo.course.id);
  };

  const handleSaveItem = async (updated: LmsItem) => {
    await putItem(updated);
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.id === updated.id);
      if (idx === -1) return [...prev, updated];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  };

  const handleSaveGuide = async (guide: WorkGuide) => {
    await putWorkGuide(guide);
    setGuides((prev) => ({ ...prev, [guide.itemId]: guide }));
  };

  const handleUpdateStatus = async (item: LmsItem, status: WorkStatus) => {
    await handleSaveItem({ ...item, status, updatedAt: new Date().toISOString() });
  };

  const handleRunAutoMap = async () => {
    if (!activeCourse) return;
    const autoRels = buildAutoRelations(activeCourse.id, courseItems);
    const saved = await mergeAutoRelations(activeCourse.id, autoRels);
    setRelations((prev) => [
      ...prev.filter((r) => r.courseId !== activeCourse.id),
      ...saved,
    ]);
  };

  const handleRunAiMap = async (task: LmsItem) => {
    if (!activeCourse) return;
    const candidates = courseItems.filter((c) => c.id !== task.id);
    const aiRels = await analyzeRelationsWithAI(settings, activeCourse.id, task, candidates);
    for (const rel of aiRels) {
      await putRelation(rel);
    }
    const fresh = await getAllRelations();
    setRelations(fresh);
  };

  const handleAddManualRelation = async (
    sourceId: string,
    targetId: string,
    type: RelationType,
    reason: string,
  ) => {
    if (!activeCourse) return;
    const rel: ItemRelation = {
      id: `${activeCourse.id}:${sourceId}->${targetId}`,
      courseId: activeCourse.id,
      sourceId,
      targetId,
      type,
      origin: 'manual',
      confidence: 1,
      reason,
    };
    await putRelation(rel);
    const fresh = await getAllRelations();
    setRelations(fresh);
  };

  const handleToggleRelation = async (rel: ItemRelation) => {
    const next = { ...rel, disabled: !rel.disabled };
    await putRelation(next);
    setRelations((prev) => prev.map((r) => (r.id === rel.id ? next : r)));
  };

  const handleDeleteRelation = async (relId: string) => {
    await deleteRelation(relId);
    setRelations((prev) => prev.filter((r) => r.id !== relId));
  };

  const handleSaveSettings = async (next: AppSettings) => {
    await saveSettings(next);
    setSettings(next);
  };

  const handleDeleteCourse = async (courseId: string) => {
    await deleteCourse(courseId);
    await reloadAll();
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'all_courses', label: 'Semua Kursus', icon: <Layers className="w-4 h-4" /> },
    { id: 'overview', label: 'Ringkasan Kursus', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'map', label: 'Peta Materi ↔ Tugas', icon: <GitBranch className="w-4 h-4" /> },
    { id: 'tasks', label: 'Daftar Tugas', icon: <ListTodo className="w-4 h-4" /> },
    { id: 'vault', label: 'Gudang PDF & Materi', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'settings', label: 'Pengaturan & AI', icon: <Settings className="w-4 h-4" /> },
  ];

  const hasGeminiKey = Boolean(settings.geminiApiKey.trim());

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside className="w-64 bg-white border-r border-slate-200 flex flex-col shrink-0 hidden md:flex">
        <div className="p-5 border-b border-slate-100 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <GitBranch className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 truncate">Peta Tugas LMS</div>
            <div className="text-[11px] text-slate-500 truncate">Ruang GTK Study Copilot</div>
          </div>
        </div>

        <nav className="p-3 space-y-1 flex-1">
          {navItems.map((n) => (
            <button
              key={n.id}
              onClick={() => setTab(n.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                tab === n.id
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {n.icon}
              {n.label}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-2.5">
          <div className={`text-[11px] px-3 py-2 rounded-xl border flex items-center gap-2 ${hasGeminiKey ? 'bg-violet-50 border-violet-200 text-violet-800' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate font-medium">
              {hasGeminiKey ? `AI: ${settings.geminiModel}` : 'AI belum diatur'}
            </span>
          </div>
          <button
            onClick={handleSync}
            disabled={syncing}
            className="w-full py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Menyinkronkan...' : 'Sync dari LMS'}
          </button>
        </div>
      </aside>

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="bg-white border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {courses.length > 0 && (
              <select
                value={activeCourse?.id || ''}
                onChange={(e) => setSelectedCourseId(e.target.value)}
                className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 max-w-md truncate cursor-pointer"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <a
              href={safeHttpUrl(activeCourse?.url || settings.lmsBaseUrl)}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-slate-500 hover:text-indigo-600 inline-flex items-center gap-1 shrink-0"
            >
              Buka LMS <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* Mobile sync + nav */}
          <div className="flex md:hidden items-center gap-1.5 overflow-x-auto w-full pt-1 border-t border-slate-100">
            <button
              onClick={handleSync}
              disabled={syncing}
              aria-label="Sync dari LMS"
              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              Sync
            </button>
            {navItems.map((n) => (
              <button
                key={n.id}
                onClick={() => setTab(n.id)}
                aria-current={tab === n.id ? 'page' : undefined}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer ${
                  tab === n.id ? 'bg-indigo-100 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {n.icon}
                <span>{n.id === 'all_courses' ? 'Semua' : n.id === 'map' ? 'Peta' : n.id === 'vault' ? 'PDF' : n.id === 'settings' ? 'AI' : n.id === 'tasks' ? 'Tugas' : 'Ringkasan'}</span>
              </button>
            ))}
          </div>
        </header>

        {/* Update available banner */}
        {updateInfo?.hasUpdate && dismissedUpdateVersion !== updateInfo.latestVersion && (
          <div className="mx-5 mt-4 px-4 py-3 rounded-xl border border-indigo-200 bg-indigo-50 text-xs text-indigo-900 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-bold">
                Update baru tersedia: v{updateInfo.latestVersion} (saat ini v{updateInfo.currentVersion})
              </div>
              {updateInfo.changelog && updateInfo.changelog.length > 0 && (
                <div className="text-[11px] text-indigo-800">
                  {updateInfo.changelog[0]}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {updateInfo.downloadUrl && (
                <a
                  href={safeHttpUrl(updateInfo.downloadUrl)}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Download v{updateInfo.latestVersion}
                </a>
              )}
              <button
                onClick={() => setDismissedUpdateVersion(updateInfo.latestVersion)}
                className="text-xs font-semibold opacity-70 hover:opacity-100 cursor-pointer"
              >
                Nanti
              </button>
            </div>
          </div>
        )}

        {/* Sync Toast */}
        {syncToast && (() => {
          const hasDiff = Boolean(
            syncToast.diff &&
              (syncToast.diff.addedTasks.length > 0 ||
                syncToast.diff.dueChanged.length > 0 ||
                syncToast.diff.newlyCompleted.length > 0 ||
                syncToast.diff.removedCount > 0),
          );
          const hasWarnings = (syncToast.warnings || []).length > 0;
          const isSlim = syncToast.ok && !hasDiff && !hasWarnings;
          return (
            <div
              className={`mx-5 mt-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
                isSlim ? 'px-3.5 py-2' : 'px-4 py-3'
              } ${
                syncToast.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {syncToast.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className={isSlim ? 'flex flex-wrap items-center gap-x-2 gap-y-0.5' : 'space-y-1'}>
                  <div className="font-semibold">
                    {syncToast.ok
                      ? `Sync berhasil (${syncToast.source === 'canvas_api' ? 'Canvas API' : 'DOM Fallback'}): ${syncToast.coursesSynced} kursus, ${syncToast.itemsSynced} item, ${syncToast.relationsCreated} relasi.`
                      : 'Sinkronisasi belum berhasil'}
                  </div>
                  {syncToast.ok && syncToast.diff && (
                    hasDiff ? (
                      <div className="flex flex-wrap gap-1.5 pt-0.5 text-[11px]">
                        {syncToast.diff.addedTasks.length > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-semibold">
                            +{syncToast.diff.addedTasks.length} tugas baru
                          </span>
                        )}
                        {syncToast.diff.dueChanged.length > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">
                            {syncToast.diff.dueChanged.length} tenggat berubah
                          </span>
                        )}
                        {syncToast.diff.newlyCompleted.length > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-semibold">
                            {syncToast.diff.newlyCompleted.length} baru selesai
                          </span>
                        )}
                        {syncToast.diff.removedCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold">
                            {syncToast.diff.removedCount} duplikat dibersihkan
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] opacity-75">· Tidak ada perubahan baru</span>
                    )
                  )}
                  {(syncToast.warnings || []).map((w, i) => (
                    <div key={i} className="text-[11px] opacity-90">
                      • {w}
                    </div>
                  ))}
                </div>
              </div>
              <button onClick={() => setSyncToast(null)} className="text-xs font-bold opacity-60 hover:opacity-100 shrink-0 cursor-pointer">
                Tutup
              </button>
            </div>
          );
        })()}

        <main className="flex-1 p-5 max-w-[1440px] w-full mx-auto">
          {!loaded ? (
            <div className="py-20 text-center text-sm text-slate-400">Memuat workspace...</div>
          ) : tab === 'settings' ? (
            <SettingsView settings={settings} onSave={handleSaveSettings} onDataChanged={reloadAll} />
          ) : !activeCourse ? (
            <div className="max-w-xl mx-auto my-12 bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-xs space-y-5">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center mx-auto shadow-md">
                <GitBranch className="w-7 h-7" />
              </div>
              <div className="space-y-2">
                <h2 className="text-xl font-bold text-slate-900">Selamat Datang di Peta Tugas LMS</h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Tarik semua tugas, modul, PDF, dan studi kasus dari <strong>lms.guru.kemendikdasmen.go.id</strong> — otomatis dipetakan keterkaitan materinya lengkap dengan panduan pengerjaan dan draf AI.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 justify-center pt-1">
                <button
                  onClick={handleSync}
                  disabled={syncing}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                  Sync dari Tab LMS
                </button>
                <button
                  onClick={handleLoadDemo}
                  className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-violet-600" />
                  Muat Demo PPDP Informatika
                </button>
              </div>
              <p className="text-xs text-slate-400">
                Pastikan Anda sudah login ke LMS di salah satu tab Chrome sebelum menekan "Sync dari Tab LMS".
              </p>
            </div>
          ) : tab === 'all_courses' ? (
            <AllCoursesView
              courses={courses}
              items={items}
              onSelectCourse={(courseId) => {
                setSelectedCourseId(courseId);
                setTab('overview');
              }}
              onOpenFocus={(item) => setFocusTaskId(item.id)}
              onDeleteCourse={handleDeleteCourse}
            />
          ) : tab === 'overview' ? (
            <OverviewView
              course={activeCourse}
              items={courseItems}
              relations={courseRelations}
              hasGeminiKey={hasGeminiKey}
              onOpenFocus={(item) => setFocusTaskId(item.id)}
              onNavigate={(next) => setTab(next)}
            />
          ) : tab === 'map' ? (
            <DependencyMapView
              course={activeCourse}
              items={courseItems}
              relations={courseRelations}
              hasGeminiKey={hasGeminiKey}
              onOpenFocus={(item) => setFocusTaskId(item.id)}
              onOpenSettings={() => setTab('settings')}
              onRunAutoMap={handleRunAutoMap}
              onRunAiMap={handleRunAiMap}
              onAddManualRelation={handleAddManualRelation}
              onToggleRelation={handleToggleRelation}
              onDeleteRelation={handleDeleteRelation}
            />
          ) : tab === 'tasks' ? (
            <TasksView
              course={activeCourse}
              items={courseItems}
              relations={courseRelations}
              onOpenFocus={(item) => setFocusTaskId(item.id)}
              onUpdateStatus={handleUpdateStatus}
            />
          ) : (
            <VaultView
              course={activeCourse}
              items={courseItems}
              relations={courseRelations}
              settings={settings}
              syncing={syncing}
              onSyncNow={handleSync}
              onOpenSettings={() => setTab('settings')}
              onSaveItem={handleSaveItem}
            />
          )}
        </main>
      </div>

      {focusTask && (
        <FocusModal
          task={focusTask}
          allItems={focusCourseItems}
          relations={focusCourseRelations}
          guide={guides[focusTask.id]}
          settings={settings}
          onClose={() => setFocusTaskId(null)}
          onOpenSettings={() => {
            setFocusTaskId(null);
            setTab('settings');
          }}
          onSaveItem={handleSaveItem}
          onSaveGuide={handleSaveGuide}
        />
      )}
    </div>
  );
}
