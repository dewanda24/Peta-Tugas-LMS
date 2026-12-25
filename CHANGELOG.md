# Changelog

Semua perubahan penting pada **Peta Tugas LMS — Ruang GTK Study Copilot** dicatat di dokumen ini.

## [1.2.4] — 2026-12-25
### Diperbaiki
- **Dukungan CDN resmi Ruang GTK untuk unduhan & ekstraksi PDF massal**: menambahkan `storage.googleapis.com/guru-lms-gtk-content-cdn-production/*` (*path-scoped*), `canvas-belajar-attachment-production.storage.googleapis.com`, dan `cdndata.appgtk.id` ke allowlist `serviceWorker.ts` dan `host_permissions` di `manifest.json`.
- **Decode HTML entity `&amp;`** pada ekstraksi link `<a href>` di `mapper.ts`, `resolveDownloadUrl()` di `downloader.ts`, `isAllowedDownloadUrl()` di `serviceWorker.ts`, dan `extractTextFromCanvasPdfUrl()` di `pdfReader.ts` agar tanda tangan URL dan parameter Canvas tidak rusak.
- **Konversi link Canvas `?wrap=1&embedded=true`** → `/files/:id/download?download_frd=1` serta mempertahankan URL bertanda tangan (`X-Amz-Signature` / `X-Goog-Signature`) apa adanya tanpa mutasi query.
- **Deteksi kedaluwarsa signed URL** (`X-Amz-Date` + `X-Amz-Expires`) dengan pesan ramah berbahasa Indonesia dan saran `Sync ulang`.
- **Perbaikan CORS fetch PDF CDN**: `pdfReader.ts` kini hanya mengirim `credentials: 'include'` ke origin LMS Ruang GTK dan memakai `credentials: 'omit'` untuk CDN publik.

## [1.2.3] — 2026-12-25
### Diperbaiki & Ditingkatkan
- **Deteksi Topik/Tahap pola desimal (`1.1.`, `2.1.`, `3.1.`) & kata kunci `Tahap/Siklus/Sesi`** di `mapper.ts`, serta fallback otomatis pada data lama yang sudah tersinkron di IndexedDB.
- **Pairing otomatis sub-bab satu tahap (`1.1 → 1.2`, `2.1 → 2.2`, `3.1 → 3.2`)** kini menjadi relasi **`Sumber Wajib`** (confidence `0.80`), bukan `referensi` lemah yang tersembunyi di mode Graf Panah.
- **Dukungan tugas mandiri tanpa file LK**: istilah peta & pencarian dinetralkan (`Tugas, Kasus & Diskusi`, `Template / Format`), ditambah badge jujur **`Mandiri · Tanpa file LK`**, **`Tanpa materi acuan`**, atau **`Ada template`**.
- **Sub-label konteks modul asli** pada kartu peta & daftar tugas (tidak lagi generik `Pengantar / Umum`).
- **Banner `Sync berhasil` dirampingkan jadi 1 baris** ketika tidak ada perubahan baru agar area peta/tugas langsung lebih lega.

## [1.2.2] — 2026-12-25
### Ditingkatkan
- **Desain ulang UI/UX `Peta Materi ↔ Tugas`**:
  - Mode **Alur Rapi** (default) yang mengelompokkan setiap tugas bersama sumber bacaannya per Topik agar bebas garis tumpang-tindih.
  - Mode **Graf Panah** dengan latar grid titik, *hover focus* + halo putih pada garis aktif, opsi sembunyikan referensi otomatis lemah, offset lengkung bertingkat, serta badge jumlah relasi (`←N` / `→N`) di tiap kartu.
  - Pencarian cepat di peta, chip filter jenis relasi interaktif, tray **Materi Belum Terhubung ke Tugas**, serta panel detail (Inspector) dengan tombol tutup (`X`), link klik antar item, dan pintasan `+ Tambah` prefill.

## [1.2.1] — 2026-12-25
### Diperbaiki
- **Critical hotfix:** `fromExtensionPage` di `serviceWorker.ts` sebelumnya mengecek `!sender.tab`, yang menolak pesan dari `dashboard.html` (karena dashboard berjalan di tab browser sehingga memiliki `sender.tab`). Sekarang dicek melalui `sender.url?.startsWith(chrome.runtime.getURL(''))`.
- Menormalkan response `SYNC_FROM_DASHBOARD` & menjaga `(syncToast.warnings || []).map(...)` di Dashboard dan Popup agar tidak memicu error `Cannot read properties of undefined (reading 'map')`.

## [1.2.0] — 2026-12-25
### Ditambahkan
- **Tampilan Semua Kursus & Hapus 1 Kursus**: ringkasan progres lintas seluruh mata kuliah, daftar tenggat terdekat lintas kursus, dan aksi hapus kursus inline.
- **Aksi PDF satuan pada kartu `Page`**: tombol `Unduh`, `Ekstrak Teks`, dan `Drop / Upload PDF` kini juga muncul untuk halaman modul yang menyematkan lampiran PDF/DOC/Drive.
- **Revisi Draf AI + Undo 1-klik**: bar revisi cepat di Mode Fokus dengan 3 preset dan input instruksi bebas.
- **Reset Riwayat Unduhan**: tombol reset `downloadedKeys` per kursus di Gudang PDF & Materi.
- **Badge Update di Popup Toolbar**: menampilkan pemberitahuan bila tersedia versi baru.

### Diperbaiki
- Pemilihan konteks materi AI kini berbasis ranking relevansi kata kunci & kesamaan topik sehingga materi di Topik 4–5 tidak terpotong diam-diam.
- Penanganan HTTP `429`/`503` Gemini API dengan 1× auto-retry dan pesan error ramah berbahasa Indonesia.

## [1.1.1] — 2026-12-25
### Ditambahkan
- `ErrorBoundary` dengan tombol pemulihan *Muat Ulang* & *Export Backup JSON*.
- Peringatan *unsaved changes* inline, tombol `Escape`, klik *backdrop*, `role="dialog"`, dan tab **Pratinjau** Markdown aman (`SafeMarkdown`) di `FocusModal`.
- Dropdown pengurutan di `Daftar Tugas` (*Topik & Modul*, *Deadline Terdekat*, *Status*, *Nilai Tertinggi*).
- *Highlight* kata kunci pencarian di snippet PDF (`VaultView`).
- Tombol `Sync` dan navigasi responsif pada header layar sempit.

### Diperbaiki
- Posisi garis panah SVG di `DependencyMapView` memakai `ResizeObserver` dan offset lengkung bertingkat untuk relasi dalam 1 kolom.
- Reset pilihan node saat berpindah filter Topik & auto-scroll panel Inspector di layar sempit.
- Konfirmasi hapus semua data di `SettingsView` diganti dialog inline (tanpa `window.confirm`).
- Tombol *Aktifkan AI → API Key* ditampilkan jelas saat API key belum diatur.

## [1.1.0] — 2026-12-25
### Ditambahkan
- **Pengingat Notifikasi Deadline** (`chrome.alarms` + `chrome.notifications`) H-24 jam & H-3 jam dengan mekanisme anti-spam per `(itemId, dueAt)`.
- **Diff Summary saat Re-Sync**: badge `+X tugas baru`, `Y tenggat berubah`, `Z baru selesai`, dan `W duplikat dibersihkan` di Dashboard & Popup.
- **Cek Update Otomatis** dari file JSON statis (`extension-version.json`) dengan cache 24 jam & banner notifikasi di Dashboard.

## [1.0.0] — 2026-12-22
### Rilis Awal & Perbaikan Stabilitas
- Dashboard all-in-one Manifest V3 (`Ringkasan`, `Peta Materi ↔ Tugas`, `Daftar Tugas`, `Gudang PDF & Materi`, `Pengaturan & AI`).
- Sync Canvas API + DOM fallback, ekstraksi teks PDF lokal via `pdf.js`, download massal terstruktur (`chrome.downloads`).
- Dukungan penuh `lms.guru.kemendikdasmen.go.id` & `lms-lti.guru.kemendikdasmen.go.id`, serta deteksi PDF inline `/preview`, penomoran `1.A./1.B.`, deduplikasi kuis/diskusi via `quiz_id`/`discussion_topic.id`, dan verifikasi `attempt >= 1` / balasan diskusi.
- Hardening keamanan MV3: header `x-goog-api-key`, validasi `sender`/URL/`filename`, penghapusan `web_accessible_resources` luas, escaping HTML pada export `.doc`, dan guard `pruneStaleCourseItems`.
- Sinkronisasi state internal TinyMCE Canvas lewat `MAIN` world & konverter Markdown lengkap (heading, list, tabel, blockquote, tautan aman).
