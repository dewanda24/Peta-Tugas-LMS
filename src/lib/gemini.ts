import type { AppSettings, ItemRelation, LmsItem, RelationType, WorkGuide } from '../types';

interface GeminiPart {
  text: string;
}

async function callGemini(
  settings: AppSettings,
  prompt: string,
  systemInstruction: string,
  jsonMode = false,
): Promise<string> {
  const apiKey = settings.geminiApiKey.trim();
  if (!apiKey) {
    throw new Error('Gemini API Key belum diisi. Silakan masukkan API key Anda di menu Pengaturan.');
  }
  const model = settings.geminiModel.trim() || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const body: Record<string, unknown> = {
    system_instruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt } as GeminiPart],
      },
    ],
    generationConfig: {
      temperature: jsonMode ? 0.2 : 0.6,
      ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
    },
  };

  let res: Response | null = null;
  let lastStatus = 0;
  let lastErrText = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    });
    if (res.ok) break;
    lastStatus = res.status;
    lastErrText = await res.text().catch(() => '');
    if ((res.status === 429 || res.status === 503) && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    break;
  }

  if (!res || !res.ok) {
    if (lastStatus === 429) {
      throw new Error('Kuota Gemini sedang penuh / rate limit (429). Tunggu beberapa detik lalu coba lagi.');
    }
    if (lastStatus === 400 || lastStatus === 401 || lastStatus === 403) {
      throw new Error(`Gemini API Key tidak valid atau ditolak (HTTP ${lastStatus}). Periksa kembali key Anda di Pengaturan & AI.`);
    }
    throw new Error(`Gemini API error (${lastStatus}): ${lastErrText.slice(0, 220)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: GeminiPart) => p.text).join('') || '';
  if (!text) {
    throw new Error('Gemini tidak mengembalikan teks. Coba ulangi atau ganti model di Pengaturan.');
  }
  return text;
}

const ID_STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'adalah', 'ini', 'itu',
  'atau', 'juga', 'akan', 'dalam', 'bisa', 'dapat', 'anda', 'kita', 'saya', 'para',
  'sebagai', 'oleh', 'tentang', 'secara', 'harus', 'lebih', 'sudah', 'belum', 'tugas',
  'topik', 'modul', 'lembar', 'kerja', 'bahan', 'materi', 'bacaan', 'silakan', 'lampiran',
  'apa', 'bagaimana', 'mengapa', 'mana', 'siapa', 'kapan', 'dimana', 'jelaskan', 'buatkan',
]);

function tokenizeForSearch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !ID_STOPWORDS.has(w));
}

function rankMaterialsByRelevance(queryText: string, candidates: LmsItem[], limit: number, sameTopicBonus?: number): LmsItem[] {
  const qTokens = tokenizeForSearch(queryText);
  const qSet = new Set(qTokens);
  const scored = candidates.map((item) => {
    const titleLower = item.title.toLowerCase();
    const bodyLower = (item.plainText || '').toLowerCase();
    let score = 0;
    if (sameTopicBonus !== undefined && item.topicNumber === sameTopicBonus) {
      score += 3;
    }
    if ((item.plainText || '').length > 40) score += 0.5;
    for (const tok of qSet) {
      if (titleLower.includes(tok)) score += 3;
      if (bodyLower.includes(tok)) {
        const occurrences = bodyLower.split(tok).length - 1;
        score += Math.min(4, occurrences * 0.8);
      }
    }
    return { item, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}

function summarizeItem(item: LmsItem, maxChars = 1800): string {
  const parts = [
    `ID: ${item.id}`,
    `Judul: ${item.title}`,
    `Jenis: ${item.kind} | Kategori: ${item.category}`,
    item.moduleName ? `Modul: ${item.moduleName}` : '',
    item.merdekaStage ? `Tahap MERDEKA: ${item.merdekaStage}` : '',
    item.fileName ? `File: ${item.fileName}` : '',
    item.rubric && item.rubric.length > 0
      ? `Rubrik:\n${item.rubric.map((r) => `- ${r.description} (${r.points} poin): ${r.longDescription || ''}`).join('\n')}`
      : '',
    item.plainText ? `Isi/Teks:\n${item.plainText.slice(0, maxChars)}` : '(Teks isi belum tersedia)',
  ];
  return parts.filter(Boolean).join('\n');
}

function parseJsonSafe<T>(raw: string): T {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(cleaned) as T;
}

/**
 * Layer 3 Semantic Dependency Mapping:
 * Reads a target task + candidate materials/PDFs and identifies which materials answer which part of the task.
 */
export async function analyzeRelationsWithAI(
  settings: AppSettings,
  courseId: string,
  task: LmsItem,
  candidates: LmsItem[],
): Promise<ItemRelation[]> {
  const eligible = candidates.filter((c) => c.id !== task.id && c.kind !== 'subheader');
  const trimmedCandidates = rankMaterialsByRelevance(
    `${task.title} ${task.plainText || ''}`,
    eligible,
    18,
    task.topicNumber,
  );

  if (trimmedCandidates.length === 0) return [];

  const system =
    'Anda adalah asisten akademik PPG / Ruang GTK Kemendikdasmen. Analisis keterkaitan antara materi (PDF, halaman, video, studi kasus, template LK, tugas sebelumnya) dan satu tugas target. Jawab HANYA dalam JSON valid berbahasa Indonesia.';

  const prompt = `
Tugas Target:
${summarizeItem(task, 2500)}

Kandidat Materi / Aktivitas Sumber:
${trimmedCandidates.map((c, idx) => `--- Kandidat #${idx + 1} ---\n${summarizeItem(c, 1200)}`).join('\n\n')}

Kembalikan JSON dengan format array objek:
{
  "relations": [
    {
      "sourceId": "persis seperti ID kandidat",
      "type": "wajib" | "studi_kasus" | "referensi" | "template" | "lanjutan",
      "confidence": 0.0 sampai 1.0,
      "pageHint": "opsional, mis. Hal. 3-5 jika ada penanda [Halaman X]",
      "reason": "penjelasan spesifik bagian mana dari materi tersebut yang menjawab butir mana di tugas target"
    }
  ]
}
Hanya sertakan kandidat yang BENAR-BENAR relevan (confidence >= 0.55).
`.trim();

  const raw = await callGemini(settings, prompt, system, true);
  const parsed = parseJsonSafe<{
    relations: Array<{
      sourceId: string;
      type: RelationType;
      confidence: number;
      pageHint?: string;
      reason: string;
    }>;
  }>(raw);

  const validIds = new Set(trimmedCandidates.map((c) => c.id));
  const out: ItemRelation[] = [];

  for (const rel of parsed.relations || []) {
    if (!validIds.has(rel.sourceId)) continue;
    out.push({
      id: `${courseId}:${rel.sourceId}->${task.id}`,
      courseId,
      sourceId: rel.sourceId,
      targetId: task.id,
      type: rel.type || 'referensi',
      origin: 'ai',
      confidence: Math.min(1, Math.max(0.55, Number(rel.confidence) || 0.75)),
      reason: rel.reason || 'Direkomendasikan AI berdasarkan kesesuaian topik.',
      pageHint: rel.pageHint || undefined,
    });
  }
  return out;
}

/**
 * Generates a detailed Indonesian step-by-step work guide grounded in linked PDFs/materials and rubric.
 */
export async function generateWorkGuideWithAI(
  settings: AppSettings,
  task: LmsItem,
  linkedMaterials: Array<{ item: LmsItem; relation: ItemRelation }>,
): Promise<WorkGuide> {
  const system =
    'Anda adalah mentor akademik PPG Indonesia yang praktis, terstruktur, dan membantu guru memahami cara mengerjakan tugas LMS berdasarkan materi terkait. Jawab HANYA dalam JSON valid berbahasa Indonesia.';

  const matsBlock = linkedMaterials.length
    ? linkedMaterials
        .map(
          (m, idx) =>
            `### Sumber #${idx + 1}: ${m.item.title} (ID: ${m.item.id}, Relasi: ${m.relation.type})\nAlasan relasi: ${m.relation.reason}\n${(m.item.plainText || '').slice(0, 2600)}`,
        )
        .join('\n\n')
    : '(Belum ada materi yang ditautkan — gunakan instruksi tugas saja.)';

  const prompt = `
Konteks Pengajar: ${settings.teacherContext}

Tugas yang akan dikerjakan:
${summarizeItem(task, 3500)}

Materi/Sumber yang Terhubung:
${matsBlock}

Buat panduan pengerjaan super jelas dalam JSON:
{
  "summary": "ringkasan 2-3 kalimat tugas ini sebenarnya meminta apa",
  "outputFormat": "format hasil akhir (mis. Dokumen DOCX/PDF tabel LK, teks langsung di editor, atau balasan forum)",
  "estimatedMinutes": angka menit realistis,
  "steps": [
    { "id": "s1", "title": "judul langkah singkat", "detail": "instruksi konkret cara mengerjakan", "sourceRef": "opsional nama materi/halaman" }
  ],
  "materialUsage": [
    { "materialTitle": "judul materi", "materialId": "ID materi jika ada", "howToUse": "spesifik bagian/konsep mana yang dipakai untuk menjawab butir tugas mana" }
  ],
  "rubricTips": ["tips agar nilai maksimal sesuai rubrik / kriteria"],
  "keyQuestions": ["pertanyaan kunci / poin wajib yang tidak boleh terlewat"]
}
`.trim();

  const raw = await callGemini(settings, prompt, system, true);
  const parsed = parseJsonSafe<Omit<WorkGuide, 'itemId' | 'generatedBy' | 'model' | 'updatedAt'>>(raw);

  return {
    itemId: task.id,
    summary: parsed.summary || 'Panduan pengerjaan tugas.',
    outputFormat: parsed.outputFormat || 'Sesuai instruksi LMS',
    estimatedMinutes: Number(parsed.estimatedMinutes) || 45,
    steps: (parsed.steps || []).map((s, idx) => ({
      id: s.id || `ai-${idx + 1}`,
      title: s.title,
      detail: s.detail,
      sourceRef: s.sourceRef,
    })),
    materialUsage: parsed.materialUsage || [],
    rubricTips: parsed.rubricTips || [],
    keyQuestions: parsed.keyQuestions || [],
    generatedBy: 'ai',
    model: settings.geminiModel,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Generates a review-ready draft grounded in linked materials + teacher notes.
 * Intentionally inserts `[...]` placeholders where the teacher should add personal classroom experiences.
 */
export async function generateDraftWithAI(
  settings: AppSettings,
  task: LmsItem,
  linkedMaterials: Array<{ item: LmsItem; relation: ItemRelation }>,
  userNotes: string,
): Promise<string> {
  const toneDesc = {
    akademis_guru: 'akademis, reflektif, dan profesional khas mahasiswa PPG / pendidik Indonesia',
    praktis_reflektif: 'praktis, langsung ke penerapan nyata di kelas, dengan refleksi yang hangat dan jujur',
    ringkas_poin: 'ringkas, terstruktur dalam poin-poin/tabel yang mudah dipindai dosen/fasilitator',
  }[settings.draftTone];

  const system = `Anda adalah asisten penyusunan draf tugas PPG/Ruang GTK berbahasa Indonesia. Gaya bahasa: ${toneDesc}. Selalu dasarkan argumen pada materi/PDF/studi kasus yang diberikan. Jika tugas meminta pengalaman nyata di kelas atau data sekolah spesifik, gunakan placeholder jelas seperti [Isi pengalaman/contoh nyata kelas Anda di sini] agar guru dapat melengkapinya sendiri secara otentik. Gunakan format Markdown rapi (heading, bullet, atau tabel jika berbentuk LK).`;

  const matsBlock = linkedMaterials.length
    ? linkedMaterials
        .map(
          (m, idx) =>
            `### Materi #${idx + 1}: ${m.item.title} (${m.relation.type})\n${(m.item.plainText || m.relation.reason).slice(0, 3500)}`,
        )
        .join('\n\n')
    : '(Tidak ada teks materi terlampir — susun kerangka jawaban berdasarkan instruksi tugas.)';

  const prompt = `
Konteks Guru: ${settings.teacherContext}

Tugas:
${summarizeItem(task, 3500)}

Materi/PDF/Studi Kasus Terhubung:
${matsBlock}

Catatan Pribadi Guru:
${userNotes.trim() || '(Belum ada catatan pribadi)'}

Tolong buatkan **Draf Lengkap Siap Review** yang menjawab seluruh butir instruksi dan kriteria rubrik. Cantumkan rujukan nama materi/halaman jika tersedia.
`.trim();

  return callGemini(settings, prompt, system, false);
}

/**
 * Revises an existing draft according to a short user instruction (e.g., shorten, turn into a table, add example).
 */
export async function refineDraftWithAI(
  settings: AppSettings,
  task: LmsItem,
  currentDraft: string,
  instruction: string,
  linkedMaterials: Array<{ item: LmsItem; relation: ItemRelation }>,
): Promise<string> {
  const system =
    'Anda adalah editor akademik PPG/Ruang GTK berbahasa Indonesia. Revisi draf yang ada sesuai instruksi pengguna tanpa menghilangkan substansi penting atau rujukan materi. Pertahankan placeholder [...] yang memang perlu diisi pengalaman pribadi guru. Kembalikan draf hasil revisi langsung dalam format Markdown rapi.';

  const matsSummary = linkedMaterials
    .slice(0, 6)
    .map((m) => `- ${m.item.title}: ${(m.item.plainText || m.relation.reason).slice(0, 600)}`)
    .join('\n');

  const prompt = `
Tugas: ${task.title}
Konteks Guru: ${settings.teacherContext}

Instruksi Revisi dari Pengguna:
"${instruction.trim()}"

Draf Saat Ini:
${currentDraft.slice(0, 12000)}

${matsSummary ? `Ringkasan Materi Terkait:\n${matsSummary}` : ''}

Tuliskan hasil revisi lengkapnya sekarang.
`.trim();

  return callGemini(settings, prompt, system, false);
}

/**
 * Q&A across indexed materials in the Knowledge Vault (relevance-ranked so later topics are never missed!).
 */
export async function askVaultWithAI(
  settings: AppSettings,
  question: string,
  materials: LmsItem[],
): Promise<string> {
  const system =
    'Anda adalah asisten pencarian materi diklat PPG. Jawab pertanyaan hanya berdasarkan potongan materi/PDF yang diberikan, sebutkan judul materi dan nomor [Halaman X] jika ada. Jika informasi tidak ada di materi, katakan dengan jujur.';

  const withText = materials.filter((m) => (m.plainText || '').length > 20);
  if (withText.length === 0) {
    throw new Error('Belum ada teks materi/PDF yang diekstrak. Upload PDF lokal atau ekstrak teks dari materi dulu.');
  }

  const ranked = rankMaterialsByRelevance(question, withText, 12);
  const context = ranked
    .map((m) => `### ${m.title} (${m.fileName || m.kind})\n${(m.plainText || '').slice(0, 3200)}`)
    .join('\n\n');

  return callGemini(settings, `Pertanyaan: ${question}\n\nKonteks Materi:\n${context}`, system, false);
}

export async function testGeminiConnection(settings: AppSettings): Promise<string> {
  return callGemini(
    settings,
    'Balas singkat dengan kalimat: "Koneksi Gemini berhasil!"',
    'Anda adalah assistant pengecekan koneksi.',
    false,
  );
}
