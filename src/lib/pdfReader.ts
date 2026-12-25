import * as pdfjsLib from 'pdfjs-dist';

let workerConfigured = false;

function ensureWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdfjs/pdf.worker.min.mjs');
  } else {
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  }
}

export interface PdfExtractResult {
  text: string;
  pageCount: number;
  extractedPages: number;
  truncated: boolean;
  isScanned: boolean;
}

function hasPdfMagicBytes(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 5) return false;
  const bytes = new Uint8Array(buffer, 0, 5);
  // "%PDF-"
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

/**
 * Extracts readable text from a PDF ArrayBuffer locally inside the browser using pdf.js.
 * Validates %PDF- header, always destroys PDF document to free worker memory, and detects scanned PDFs.
 */
export async function extractTextFromPdfBuffer(
  buffer: ArrayBuffer,
  maxPages = 25,
): Promise<PdfExtractResult> {
  if (!hasPdfMagicBytes(buffer)) {
    throw new Error('Isi file bukan PDF valid (kemungkinan halaman login HTML, redirect, atau file rusak).');
  }

  ensureWorker();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  try {
    const pageCount = pdf.numPages;
    const limit = Math.min(pageCount, Math.max(1, maxPages));
    const chunks: string[] = [];
    let rawCharCount = 0;

    for (let p = 1; p <= limit; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const lines = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (lines) {
        rawCharCount += lines.length;
        chunks.push(`[Halaman ${p}]\n${lines}`);
      }
      page.cleanup();
    }

    return {
      text: chunks.join('\n\n'),
      pageCount,
      extractedPages: limit,
      truncated: pageCount > limit,
      isScanned: rawCharCount < 20,
    };
  } finally {
    await pdf.cleanup();
    await loadingTask.destroy();
  }
}

export async function extractTextFromPdfFile(file: File, maxPages = 25): Promise<PdfExtractResult> {
  const buf = await file.arrayBuffer();
  return extractTextFromPdfBuffer(buf, maxPages);
}

/**
 * Attempts to download a Canvas or official GTK CDN PDF URL locally with an AbortController timeout,
 * then validates & extracts its text inside the browser.
 * Sends session cookies only to Ruang GTK LMS origins so public CDN CORS headers (*) aren't rejected.
 */
export async function extractTextFromCanvasPdfUrl(
  rawUrl: string,
  maxPages = 25,
  timeoutMs = 25_000,
): Promise<PdfExtractResult> {
  const url = rawUrl
    .trim()
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&');
  let isLmsOrigin = false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    isLmsOrigin = host === 'lms.guru.kemendikdasmen.go.id' || host === 'lms-lti.guru.kemendikdasmen.go.id';
  } catch {
    // ignore invalid URL; fetch will throw
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: isLmsOrigin ? 'include' : 'omit',
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Timeout mengunduh PDF (> ${Math.round(timeoutMs / 1000)} detik). Coba lagi atau upload manual.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error(`Sesi LMS habis atau akses ditolak (HTTP ${res.status}). Login ulang di LMS atau upload PDF manual.`);
  }
  if (!res.ok) {
    throw new Error(`Gagal mengunduh PDF (HTTP ${res.status}). Pastikan Anda masih login di LMS atau drop file PDF manual.`);
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new Error('Server mengembalikan halaman login/HTML, bukan file PDF. Login dulu di LMS atau upload file PDF manual.');
  }
  const buf = await res.arrayBuffer();
  return extractTextFromPdfBuffer(buf, maxPages);
}
