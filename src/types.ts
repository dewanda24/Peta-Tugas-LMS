export type LmsItemKind =
  | 'assignment'
  | 'discussion'
  | 'quiz'
  | 'page'
  | 'file'
  | 'external_url'
  | 'subheader'
  | 'module_meta';

export type TaskCategory =
  | 'lk'
  | 'studi_kasus'
  | 'diskusi'
  | 'kuis'
  | 'refleksi'
  | 'aksi_nyata'
  | 'tugas'
  | 'materi_pdf'
  | 'materi_video'
  | 'materi_bacaan';

export type WorkStatus =
  | 'not_started'
  | 'in_progress'
  | 'draft_ready'
  | 'submitted'
  | 'graded'
  | 'missing';

export type MerdekaStage =
  | 'Mulai dari Diri'
  | 'Eksplorasi Konsep'
  | 'Ruang Kolaborasi'
  | 'Demonstrasi Kontekstual'
  | 'Elaborasi Pemahaman'
  | 'Koneksi Antar Materi'
  | 'Aksi Nyata'
  | 'Evaluasi / Ujian'
  | 'Pengantar / Umum';

export interface Course {
  id: string;
  canvasId?: string;
  name: string;
  code?: string;
  term?: string;
  url: string;
  source: 'canvas_api' | 'dom_fallback' | 'demo';
  lastSyncedAt: string;
  modulesCount?: number;
}

export interface RubricCriterion {
  id: string;
  description: string;
  longDescription?: string;
  points: number;
}

export interface EmbeddedLink {
  label: string;
  url: string;
  kind: 'pdf' | 'doc' | 'video' | 'drive' | 'canvas_file' | 'canvas_page' | 'external';
  canvasFileId?: string;
}

export interface LmsItem {
  id: string; // `${courseId}:${kind}:${externalId}`
  courseId: string;
  canvasId?: string;
  moduleId?: string;
  moduleName?: string;
  modulePosition?: number;
  itemPosition?: number;
  merdekaStage?: MerdekaStage;
  topicNumber?: number; // e.g. 1 for Topik 1, 2 for Topik 2
  kind: LmsItemKind;
  category: TaskCategory;
  isTask: boolean;
  title: string;
  url: string;
  htmlBody?: string;
  plainText?: string; // Extracted text from page/assignment/PDF
  extractedSource?: 'html' | 'pdf_canvas' | 'pdf_local' | 'manual';
  extractedPages?: number;
  localDownloadedAt?: string;
  localDownloadPath?: string;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  dueAt?: string;
  unlockAt?: string;
  pointsPossible?: number;
  submissionTypes?: string[];
  score?: number | null;
  status: WorkStatus;
  completed?: boolean;
  locked?: boolean;
  rubric?: RubricCriterion[];
  embeddedLinks: EmbeddedLink[];
  userNotes: string;
  draftContent: string;
  draftUpdatedAt?: string;
  checklistDone: Record<string, boolean>;
  createdAt: string;
  updatedAt: string;
}

export type RelationType =
  | 'wajib'       // Must read/use this source to answer the target task
  | 'studi_kasus' // Case study source for a case study LK/assignment
  | 'referensi'   // Supporting reference material
  | 'lanjutan'    // Task B builds upon output of Task A
  | 'template';   // Template file / LK format

export type RelationOrigin = 'explicit_link' | 'module_sequence' | 'rule_match' | 'ai' | 'manual';

export interface ItemRelation {
  id: string; // `${courseId}:${sourceId}->${targetId}`
  courseId: string;
  sourceId: string;
  targetId: string;
  type: RelationType;
  origin: RelationOrigin;
  confidence: number; // 0.0 - 1.0
  reason: string;     // Human-readable explanation in Indonesian
  pageHint?: string;  // e.g. "Hal. 4–7"
  disabled?: boolean; // User can soft-disable auto links
}

export interface WorkGuideStep {
  id: string;
  title: string;
  detail: string;
  sourceRef?: string;
}

export interface WorkGuide {
  itemId: string;
  summary: string;
  outputFormat: string;
  estimatedMinutes: number;
  steps: WorkGuideStep[];
  materialUsage: Array<{
    materialTitle: string;
    materialId?: string;
    howToUse: string;
  }>;
  rubricTips: string[];
  keyQuestions: string[];
  generatedBy: 'ai' | 'rule_based';
  model?: string;
  updatedAt: string;
}

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  lmsBaseUrl: string;
  autoMapOnSync: boolean;
  autoExtractPdfText: boolean;
  maxPdfPagesToExtract: number;
  downloadFolderPrefix: string;
  enableDeadlineAlerts: boolean;
  enableUpdateCheck: boolean;
  updateManifestUrl: string;
  draftTone: 'akademis_guru' | 'praktis_reflektif' | 'ringkas_poin';
  teacherContext: string; // e.g., "Guru Informatika SMK kelas X, Kurikulum Merdeka"
}

export interface SyncDiff {
  addedTasks: string[];
  dueChanged: Array<{ title: string; oldDueAt?: string; newDueAt?: string }>;
  newlyCompleted: string[];
  removedCount: number;
}

export interface SyncReport {
  ok: boolean;
  source: 'canvas_api' | 'dom_fallback';
  coursesSynced: number;
  itemsSynced: number;
  relationsCreated: number;
  warnings: string[];
  diff?: SyncDiff;
  syncedAt: string;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  downloadUrl?: string;
  changelog?: string[];
  releasedAt?: string;
  checkedAt: string;
  error?: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  lmsBaseUrl: 'https://lms.guru.kemendikdasmen.go.id',
  autoMapOnSync: true,
  autoExtractPdfText: false,
  maxPdfPagesToExtract: 25,
  downloadFolderPrefix: 'Peta-LMS',
  enableDeadlineAlerts: true,
  enableUpdateCheck: true,
  updateManifestUrl: 'https://ppg-informatika-upi-2026.vercel.app/extension-version.json',
  draftTone: 'akademis_guru',
  teacherContext: 'Mahasiswa PPG / Guru Informatika, pembelajaran berbasis Kurikulum Merdeka.',
};
