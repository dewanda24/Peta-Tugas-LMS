import type { ItemRelation, LmsItem, RelationType, TaskCategory, WorkStatus } from '../../types';
import { detectTopicNumber } from '../../lib/mapper';

export const STATUS_META: Record<WorkStatus, { label: string; badge: string; dot: string }> = {
  not_started: {
    label: 'Belum Mulai',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
    dot: 'bg-slate-400',
  },
  in_progress: {
    label: 'Dikerjakan',
    badge: 'bg-blue-50 text-blue-700 border-blue-200',
    dot: 'bg-blue-500',
  },
  draft_ready: {
    label: 'Draf Siap',
    badge: 'bg-violet-50 text-violet-700 border-violet-200',
    dot: 'bg-violet-500',
  },
  submitted: {
    label: 'Terkirim',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-500',
  },
  graded: {
    label: 'Dinilai',
    badge: 'bg-teal-50 text-teal-800 border-teal-200',
    dot: 'bg-teal-500',
  },
  missing: {
    label: 'Terlewat',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    dot: 'bg-rose-500',
  },
};

export const CATEGORY_LABEL: Record<TaskCategory, string> = {
  lk: 'LK',
  studi_kasus: 'Studi Kasus',
  diskusi: 'Diskusi',
  kuis: 'Kuis',
  refleksi: 'Refleksi',
  aksi_nyata: 'Aksi Nyata',
  tugas: 'Tugas',
  materi_pdf: 'PDF',
  materi_video: 'Video',
  materi_bacaan: 'Bacaan',
};

export const CATEGORY_STYLE: Record<TaskCategory, string> = {
  lk: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  studi_kasus: 'bg-amber-50 text-amber-800 border-amber-200',
  diskusi: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  kuis: 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200',
  refleksi: 'bg-purple-50 text-purple-800 border-purple-200',
  aksi_nyata: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  tugas: 'bg-blue-50 text-blue-800 border-blue-200',
  materi_pdf: 'bg-rose-50 text-rose-700 border-rose-200',
  materi_video: 'bg-orange-50 text-orange-700 border-orange-200',
  materi_bacaan: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const RELATION_META: Record<RelationType, { label: string; color: string; stroke: string; badge: string }> = {
  wajib: {
    label: 'Sumber Wajib',
    color: 'text-indigo-700',
    stroke: '#4f46e5',
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  studi_kasus: {
    label: 'Kasus Utama',
    color: 'text-amber-700',
    stroke: '#d97706',
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  template: {
    label: 'Template / Format',
    color: 'text-emerald-700',
    stroke: '#059669',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  referensi: {
    label: 'Referensi',
    color: 'text-slate-600',
    stroke: '#64748b',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  lanjutan: {
    label: 'Alur Lanjutan',
    color: 'text-cyan-700',
    stroke: '#0891b2',
    badge: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  },
};

export function formatDueDate(iso?: string): { text: string; urgent: boolean; overdue: boolean } {
  if (!iso) return { text: 'Tanpa tenggat', urgent: false, overdue: false };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { text: '—', urgent: false, overdue: false };
  const diffMs = d.getTime() - Date.now();
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  const formatted = d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  if (diffMs < 0) {
    return { text: `Lewat (${formatted})`, urgent: true, overdue: true };
  }
  if (diffDays <= 3) {
    return { text: `${diffDays <= 0 ? 'Hari ini' : `H-${diffDays}`} · ${formatted}`, urgent: true, overdue: false };
  }
  return { text: formatted, urgent: false, overdue: false };
}

export function isTaskDone(item: LmsItem): boolean {
  return item.status === 'submitted' || item.status === 'graded';
}

export function getEffectiveTopicNumber(item: LmsItem): number | undefined {
  return item.topicNumber ?? detectTopicNumber(item.moduleName, item.title);
}

export function getItemSubLabel(item: LmsItem): string {
  if (item.merdekaStage && item.merdekaStage !== 'Pengantar / Umum') {
    return item.merdekaStage;
  }
  const mod = item.moduleName?.trim();
  if (mod && mod.toLowerCase() !== item.title.trim().toLowerCase()) {
    return mod;
  }
  const t = getEffectiveTopicNumber(item);
  if (t !== undefined) return `Topik / Tahap ${t}`;
  return 'Umum';
}

export function hasWorksheetTemplate(item: LmsItem, incoming: ItemRelation[]): boolean {
  if (incoming.some((r) => !r.disabled && r.type === 'template')) return true;
  if (item.fileName && /\.(pdf|docx?|pptx?|xlsx?)$/i.test(item.fileName)) return true;
  if (
    (item.embeddedLinks || []).some(
      (l) => l.kind === 'pdf' || l.kind === 'doc' || l.kind === 'canvas_file' || l.kind === 'drive',
    )
  ) {
    return true;
  }
  return false;
}

export function safeHttpUrl(rawUrl: string | undefined | null): string {
  if (!rawUrl || !rawUrl.trim()) return '#';
  try {
    const u = new URL(rawUrl.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '#';
  } catch {
    return '#';
  }
}
