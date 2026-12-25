# Panduan Kontribusi

Terima kasih ingin ikut mengembangkan **Peta Tugas LMS**!

## Menjalankan Secara Lokal
```bash
git clone https://github.com/dewanda24/Peta-Tugas-LMS.git
cd Peta-Tugas-LMS
npm ci
npm run typecheck
npm run build
```
Muat folder `dist/` di Chrome/Edge melalui `chrome://extensions/` → **Developer mode** → **Load unpacked**.

## Struktur Direktori
- `public/manifest.json` — Konfigurasi ekstensi Chrome MV3
- `scripts/prepare-assets.mjs` — Menyalin `pdf.worker.min.mjs`, `lmsBridge.css`, & membuat ikon
- `src/background/serviceWorker.ts` — Router pesan aman, validasi download, alarms/notifications, TinyMCE injector
- `src/content/lmsBridge.ts` — Sinkronisasi Canvas API, DOM fallback, widget mengambang, parser Markdown
- `src/db/store.ts` — Penyimpanan lokal IndexedDB & `chrome.storage.local`
- `src/lib/` — `mapper.ts`, `downloader.ts`, `pdfReader.ts`, `gemini.ts`, `exporter.ts`, `updater.ts`
- `src/dashboard/` — Aplikasi React Dashboard & semua komponen tampilan
- `src/popup/` — Popup ringkas di toolbar browser

## Aturan Wajib Sebelum PR
1. **Jangan pernah meng-commit** Gemini API key, file `.env`, backup `.json`, atau data kursus pribadi.
2. Pastikan `npm run typecheck && npm run build` lulus tanpa error.
3. Jaga prinsip etika akademik: **jangan menambahkan fitur auto-submit** ke LMS.
4. Uji perubahan dengan data demo maupun sesi LMS nyata sebelum membuka Pull Request.
