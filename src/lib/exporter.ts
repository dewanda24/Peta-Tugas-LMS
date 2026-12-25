import type { Course, ItemRelation, LmsItem } from '../types';

function downloadBlob(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(value: string | number | undefined | null): string {
  const s = value === undefined || value === null ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportTasksCsv(
  course: Course | undefined,
  items: LmsItem[],
  relations: ItemRelation[],
): void {
  const itemById = new Map(items.map((i) => [i.id, i]));
  const tasks = items.filter((i) => i.isTask);
  const headers = [
    'Kursus',
    'Topik',
    'Tahap MERDEKA',
    'Judul Tugas',
    'Kategori',
    'Status',
    'Deadline',
    'Poin',
    'Materi Terhubung',
    'URL LMS',
  ];

  const rows = tasks.map((t) => {
    const linked = relations
      .filter((r) => r.targetId === t.id && !r.disabled)
      .map((r) => itemById.get(r.sourceId)?.title)
      .filter(Boolean)
      .join(' | ');
    return [
      course?.name || t.courseId,
      t.topicNumber ? `Topik ${t.topicNumber}` : t.moduleName || '',
      t.merdekaStage || '',
      t.title,
      t.category,
      t.status,
      t.dueAt ? new Date(t.dueAt).toLocaleString('id-ID') : '',
      t.pointsPossible ?? '',
      linked,
      t.url,
    ]
      .map(csvEscape)
      .join(',');
  });

  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const slug = (course?.name || 'tugas-lms').replace(/[^a-z0-9]+/gi, '_').slice(0, 40);
  downloadBlob(csv, `${slug}.csv`, 'text/csv;charset=utf-8');
}

function formatIcsDate(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    'T' +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z'
  );
}

export function exportDeadlinesIcs(items: LmsItem[], courseName = 'LMS Ruang GTK'): void {
  const tasksWithDue = items.filter((i) => i.isTask && i.dueAt);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Peta Tugas LMS//Ruang GTK Study Copilot//ID',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  for (const t of tasksWithDue) {
    const start = formatIcsDate(t.dueAt!);
    const endDate = new Date(new Date(t.dueAt!).getTime() + 60 * 60 * 1000).toISOString();
    const end = formatIcsDate(endDate);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${t.id.replace(/[^a-zA-Z0-9_-]/g, '_')}@peta-tugas-lms`,
      `DTSTAMP:${formatIcsDate(new Date().toISOString())}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:[${t.category.toUpperCase()}] ${t.title.replace(/\r?\n/g, ' ')}`,
      `DESCRIPTION:${courseName} — ${t.url}`,
      `URL:${t.url}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  downloadBlob(lines.join('\r\n'), 'deadline-tugas-lms.ics', 'text/calendar;charset=utf-8');
}

export function exportDraftMarkdown(task: LmsItem): void {
  const header = `# ${task.title}\n\n- **Tahap:** ${task.merdekaStage || '-'}\n- **Modul:** ${task.moduleName || '-'}\n- **Deadline:** ${task.dueAt ? new Date(task.dueAt).toLocaleString('id-ID') : '-'}\n- **URL LMS:** ${task.url}\n\n---\n\n`;
  const slug = task.title.replace(/[^a-z0-9]+/gi, '_').slice(0, 50);
  downloadBlob(header + (task.draftContent || '(Draf masih kosong)'), `${slug}.md`, 'text/markdown;charset=utf-8');
}

function escapeHtml(value: string | undefined | null): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Exports draft as a Word-compatible `.doc` HTML file so teachers can open it directly in MS Word / Google Docs.
 */
export function exportDraftWordDoc(task: LmsItem): void {
  const safeTitle = escapeHtml(task.title);
  const safeStage = escapeHtml(task.merdekaStage || '-');
  const safeModule = escapeHtml(task.moduleName || '-');
  const safeUrl = escapeHtml(task.url || '-');
  const escaped = escapeHtml(task.draftContent || '')
    .replace(/^### (.*)$/gm, '<h3>$1</h3>')
    .replace(/^## (.*)$/gm, '<h2>$1</h2>')
    .replace(/^# (.*)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br/>');

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>${safeTitle}</title>
<style>body{font-family:Calibri,Arial,sans-serif;line-height:1.5;max-width:720px;margin:24px auto;color:#111;}h1,h2,h3{color:#1e3a8a;}</style>
</head>
<body>
<h1>${safeTitle}</h1>
<p><strong>Tahap:</strong> ${safeStage} | <strong>Modul:</strong> ${safeModule}<br/>
<strong>Sumber LMS:</strong> ${safeUrl}</p>
<hr/>
<div>${escaped}</div>
</body></html>`;
  const slug = task.title.replace(/[^a-z0-9]+/gi, '_').slice(0, 50);
  downloadBlob('\uFEFF' + html, `${slug}.doc`, 'application/msword;charset=utf-8');
}

export function downloadTextFile(content: string, fileName: string, mimeType = 'application/json'): void {
  downloadBlob(content, fileName, mimeType);
}
