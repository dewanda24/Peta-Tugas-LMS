import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AppSettings, UpdateInfo } from '../../types';
import { testGeminiConnection } from '../../lib/gemini';
import { checkForExtensionUpdate, getCurrentExtensionVersion } from '../../lib/updater';
import { downloadTextFile } from '../../lib/exporter';
import { clearAllData, exportFullBackup, importFullBackup } from '../../db/store';
import { safeHttpUrl } from './uiHelpers';

interface SettingsViewProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => Promise<void>;
  onDataChanged: () => Promise<void>;
}

export function SettingsView({ settings, onSave, onDataChanged }: SettingsViewProps) {
  const [form, setForm] = useState<AppSettings>(settings);
  const [testing, setTesting] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setMessage(null);
    try {
      const info = await checkForExtensionUpdate(form.updateManifestUrl, true);
      setUpdateInfo(info);
      if (info.error) {
        setMessage({ ok: false, text: `Cek update gagal: ${info.error}` });
      } else if (info.hasUpdate) {
        setMessage({ ok: true, text: `Update baru tersedia: v${info.latestVersion}!` });
      } else {
        setMessage({ ok: true, text: `Versi Anda sudah paling baru (v${info.currentVersion}).` });
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(form);
    setMessage({ ok: true, text: 'Pengaturan disimpan lokal di browser Anda.' });
  };

  const handleTest = async () => {
    setTesting(true);
    setMessage(null);
    try {
      const reply = await testGeminiConnection(form);
      setMessage({ ok: true, text: `Respon Gemini: ${reply.trim()}` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Koneksi gagal.' });
    } finally {
      setTesting(false);
    }
  };

  const handleExport = async () => {
    const json = await exportFullBackup();
    downloadTextFile(json, `peta-tugas-lms-backup-${new Date().toISOString().slice(0, 10)}.json`);
  };

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const res = await importFullBackup(text);
      await onDataChanged();
      setMessage({ ok: true, text: `Berhasil mengimpor ${res.courses} kursus & ${res.items} item.` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Gagal impor backup.' });
    }
  };

  const handleClear = async () => {
    await clearAllData();
    await onDataChanged();
    setConfirmClear(false);
    setMessage({ ok: true, text: 'Seluruh data lokal telah dikosongkan.' });
  };

  return (
    <div className="max-w-3xl space-y-6">
      {message && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            message.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {message.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{message.text}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-600" />
            Konfigurasi AI (Gemini API)
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            API Key disimpan <strong>hanya di browser lokal Anda</strong> (`chrome.storage.local`) dan hanya dipakai untuk memanggil Gemini API saat Anda menekan tombol AI.
          </p>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5" /> Gemini API Key
          </label>
          <input
            type="password"
            value={form.geminiApiKey}
            onChange={(e) => setForm({ ...form, geminiApiKey: e.target.value })}
            placeholder="AIza..."
            className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
          />
          <p className="text-[11px] text-slate-400">
            Dapatkan key gratis di <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">Google AI Studio</a>.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Model Gemini</label>
            <select
              value={form.geminiModel}
              onChange={(e) => setForm({ ...form, geminiModel: e.target.value })}
              className="w-full text-xs px-3 py-2.5 rounded-xl border border-slate-300 bg-slate-50"
            >
              <option value="gemini-2.5-flash">gemini-2.5-flash (Cepat & Hemat)</option>
              <option value="gemini-2.5-pro">gemini-2.5-pro (Analisis Mendalam)</option>
              <option value="gemini-2.0-flash">gemini-2.0-flash</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Gaya Bahasa Draf</label>
            <select
              value={form.draftTone}
              onChange={(e) => setForm({ ...form, draftTone: e.target.value as AppSettings['draftTone'] })}
              className="w-full text-xs px-3 py-2.5 rounded-xl border border-slate-300 bg-slate-50"
            >
              <option value="akademis_guru">Akademis & Reflektif (PPG)</option>
              <option value="praktis_reflektif">Praktis Konteks Kelas</option>
              <option value="ringkas_poin">Ringkas Poin / Tabel LK</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-slate-700">Konteks Mengajar Anda (untuk Draf & Panduan)</label>
          <textarea
            value={form.teacherContext}
            onChange={(e) => setForm({ ...form, teacherContext: e.target.value })}
            rows={2}
            placeholder="Mis. Mahasiswa PPG Informatika 2026, mengajar kelas X SMK, Kurikulum Merdeka."
            className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">URL Dasar LMS</label>
            <input
              type="url"
              value={form.lmsBaseUrl}
              onChange={(e) => setForm({ ...form, lmsBaseUrl: e.target.value })}
              className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Maks. Halaman Ekstraksi PDF</label>
            <input
              type="number"
              min={1}
              max={100}
              value={form.maxPdfPagesToExtract}
              onChange={(e) => setForm({ ...form, maxPdfPagesToExtract: Number(e.target.value) || 25 })}
              className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Nama Folder Download Otomatis</label>
            <input
              type="text"
              value={form.downloadFolderPrefix || 'Peta-LMS'}
              onChange={(e) => setForm({ ...form, downloadFolderPrefix: e.target.value })}
              placeholder="Peta-LMS"
              className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50"
            />
            <p className="text-[10px] text-slate-400">
              Disimpan ke <code>Downloads/{form.downloadFolderPrefix || 'Peta-LMS'}/Kursus/Topik-X/</code>
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(form.autoExtractPdfText)}
              onChange={(e) => setForm({ ...form, autoExtractPdfText: e.target.checked })}
              className="rounded accent-indigo-600"
            />
            <span>Otomatis indeks teks PDF di background setelah Sync</span>
          </label>
        </div>

        {/* Notifications & Update Checker */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 text-indigo-600" />
            Notifikasi Deadline & Cek Update Otomatis (v{getCurrentExtensionVersion()})
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.enableDeadlineAlerts !== false}
                onChange={(e) => setForm({ ...form, enableDeadlineAlerts: e.target.checked })}
                className="rounded accent-indigo-600"
              />
              <span>Pengingat notifikasi H-24 jam & H-3 jam</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.enableUpdateCheck !== false}
                onChange={(e) => setForm({ ...form, enableUpdateCheck: e.target.checked })}
                className="rounded accent-indigo-600"
              />
              <span>Cek update harian dari web angkatan</span>
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[240px] space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">URL Manifest Versi (HTTPS JSON)</label>
              <input
                type="url"
                value={form.updateManifestUrl || 'https://ppg-informatika-upi-2026.vercel.app/extension-version.json'}
                onChange={(e) => setForm({ ...form, updateManifestUrl: e.target.value })}
                className="w-full text-xs px-3 py-2 rounded-xl border border-slate-300 bg-slate-50"
              />
            </div>
            <button
              type="button"
              onClick={handleCheckUpdate}
              disabled={checkingUpdate}
              className="px-3.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              Cek Update Sekarang
            </button>
          </div>
          {updateInfo?.hasUpdate && updateInfo.downloadUrl && (
            <div className="text-xs bg-indigo-50 border border-indigo-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-indigo-900">
                Versi <strong>v{updateInfo.latestVersion}</strong> tersedia!
              </span>
              <a
                href={safeHttpUrl(updateInfo.downloadUrl)}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1 rounded-lg bg-indigo-600 text-white font-semibold"
              >
                Download ZIP
              </a>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" /> Simpan Pengaturan
          </button>
          <button
            type="button"
            onClick={handleTest}
            disabled={testing || !form.geminiApiKey.trim()}
            className="px-4 py-2 rounded-xl bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-800 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            Tes Koneksi Gemini
          </button>
        </div>
      </form>

      {/* Backup & Danger zone */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
        <h3 className="text-sm font-bold text-slate-900">Backup & Manajemen Data Lokal</h3>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleExport}
            className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Backup JSON
          </button>
          <label className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Impor Backup JSON
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImport(f);
                e.target.value = '';
              }}
            />
          </label>
          {!confirmClear ? (
            <button
              onClick={() => setConfirmClear(true)}
              className="px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ml-auto"
            >
              <Trash2 className="w-3.5 h-3.5" /> Kosongkan Semua Data
            </button>
          ) : (
            <div className="ml-auto flex flex-wrap items-center gap-2 bg-rose-50 border border-rose-200 rounded-xl px-3 py-1.5 text-xs text-rose-900">
              <span className="font-semibold">Hapus semua data lokal?</span>
              <button
                onClick={handleClear}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
              >
                Ya, Hapus
              </button>
              <button
                onClick={() => setConfirmClear(false)}
                className="px-2 py-1 font-semibold opacity-75 hover:opacity-100 cursor-pointer"
              >
                Batal
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
