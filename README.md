# Peta Tugas LMS — Ruang GTK Study Copilot

![Version](https://img.shields.io/badge/version-1.2.4-4f46e5)
![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-2563eb)
![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178c6)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-10b981)

Ekstensi Chrome/Edge (**Manifest V3**) untuk membantu peserta PPG dan diklat di **LMS Ruang GTK Kemendikdasmen (Canvas)** mengelola **seluruh tugas**, memetakan **keterkaitan materi ↔ tugas** (contoh: *PDF 1 → LK 1*, *Studi Kasus 1 → LK Studi Kasus 1*), membaca **panduan pengerjaan**, mengunduh materi massal, serta menyusun **draf jawaban berbantuan AI Gemini** secara lokal dan aman.

> **Catatan Etika:** Ekstensi ini adalah **alat bantu belajar, tracking, dan penyusunan draf** — **tidak pernah auto-submit** ke LMS dan tidak menyimpan password akun `belajar.id`.

---

## Pratinjau Antarmuka (Mode Demo)

| Peta Materi ↔ Tugas (Mode Graf Panah) | Mode Fokus Split-Screen & Pratinjau Draf AI |
| :---: | :---: |
| ![Peta Materi ke Tugas Mode Graf Panah](docs/screenshots/peta-graf-panah.webp) | ![Mode Fokus Split-Screen dan Pratinjau Draf AI](docs/screenshots/mode-fokus-ai.webp) |
| **Gudang PDF Massal & Tanya AI Lintas Materi** | **Ringkasan Lintas Semua Kursus & Deadline** |
| ![Gudang PDF dan Tanya AI Lintas Materi](docs/screenshots/gudang-pdf-ai.webp) | ![Ringkasan Semua Kursus dan Tenggat Terdekat](docs/screenshots/semua-kursus.webp) |

---

## Fitur Utama

- **Lintas Semua Kursus (`Semua Kursus`)**: pantau tenggat terdekat & progres seluruh mata kuliah (`lms.guru.kemendikdasmen.go.id` dan `lms-lti.guru.kemendikdasmen.go.id`) dalam satu layar, lengkap dengan tombol hapus 1 kursus.
- **Sync Akurat Canvas API + Verifikasi Dalam**:
  - Mendukung kursus tanpa tab *File*/*Halaman*/*Tugas*/*Diskusi* (membaca langsung dari Modul & slug halaman).
  - Deduplikasi otomatis kuis/diskusi yang juga muncul di `/assignments` (`quiz_id` & `discussion_topic.id`).
  - Verifikasi `attempt >= 1` (`submissions/self` & `quiz_submissions`) dan balasan akun sendiri di forum diskusi — tidak salah menandai tugas `must_view` sebagai *Terkirim*.
  - **Diff Summary** setiap re-sync (`+tugas baru`, perubahan tenggat, baru selesai, duplikat dibersihkan).
- **Peta Keterkaitan Materi ↔ Tugas (3 Lapis)**:
  1. Tautan langsung & lampiran di dalam instruksi tugas.
  2. Aturan pencocokan PPG/MERDEKA & penomoran `1.A.`/`1.B.` (`Studi Kasus X → LK Studi Kasus X`, `Template LK X → LK X`, `PDF X → LK X`).
  3. Analisis semantik **Gemini AI** dengan rujukan halaman + fitur *Hubungkan Manual*.
- **Mode Fokus ("Kerjakan di Sini")**:
  - Layar terbelah: instruksi tugas, materi/PDF terkait, & catatan kelas di kiri; **Panduan & Checklist** serta **Editor Draf** (tab *Edit* / *Pratinjau Markdown* aman) di kanan.
  - **Revisi Draf AI + Undo 1-klik**, tombol **Sisipkan ke Editor LMS** (tersinkron ke state internal TinyMCE Canvas), serta export `.md` & Word `.doc`.
  - Peringatan *unsaved changes* & dukungan tombol `Escape`.
- **Download & Indeks Massal PDF/LK**:
  - Unduh rapi ke `Downloads/Peta-LMS/<Kursus>/Topik-X/` (mendukung file modul, lampiran tugas, PDF inline `/preview`, dan Google Drive/Docs/Slides/Sheets).
  - Ekstraksi teks PDF lokal dengan `pdf.js` (validasi header `%PDF-` + deteksi PDF hasil scan gambar + tracking anti-duplikat per tautan + reset riwayat).
  - Pencarian teks lintas PDF dengan *highlight* & **Tanya Lintas Materi AI** berbasis ranking relevansi kata kunci.
- **Pengingat Deadline & Cek Update Otomatis**:
  - Notifikasi desktop H-24 jam & H-3 jam (`chrome.alarms` + `chrome.notifications`).
  - Cek versi terbaru dari `extension-version.json` statis (cache 24 jam, bisa dimatikan di Pengaturan).
- **Export & Backup Lokal**: CSV tugas, kalender `.ics`, serta backup/impor penuh `.json`.

---

## Cara Pasang (Pengguna Akhir)

1. Unduh rilis terbaru **`Peta-Tugas-LMS-v1.2.4.zip`** dari [GitHub Releases](https://github.com/dewanda24/Peta-Tugas-LMS/releases/latest) lalu **ekstrak** ke folder tetap (jangan dihapus setelah dipasang, mis. `Documents/Peta-Tugas-LMS/`).
2. Buka `chrome://extensions/` di Google Chrome atau `edge://extensions/` di Microsoft Edge desktop.
3. Aktifkan **Developer mode** (pojok kanan atas).
4. Klik **Load unpacked** → pilih folder hasil ekstrak (yang berisi `manifest.json`).
5. Login ke `https://lms.guru.kemendikdasmen.go.id/` (atau `https://lms-lti.guru.kemendikdasmen.go.id/`), buka ikon **Peta Tugas LMS** → **Buka Dashboard** → **Sync dari Tab LMS**.

---

## Pengembangan Lokal (Developer)

```bash
git clone https://github.com/dewanda24/Peta-Tugas-LMS.git
cd Peta-Tugas-LMS
npm ci
npm run typecheck
npm run build
```

Hasil build siap pakai berada di folder `dist/`. Untuk informasi lebih detail, lihat [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Hosting Update Otomatis (Web Angkatan)

1. Unggah `Peta-Tugas-LMS-v1.2.4.zip` ke folder publik statis web Anda (mis. `public/downloads/`).
2. Salin [extension-version.example.json](extension-version.example.json) menjadi `public/extension-version.json` dan sesuaikan `downloadUrl`.
3. Ekstensi akan memeriksa file JSON tersebut secara berkala (1×/24 jam) tanpa mengirim data pengguna apa pun.

---

## Dokumen Terkait

- [CHANGELOG.md](CHANGELOG.md) — Riwayat perubahan setiap versi
- [SECURITY.md](SECURITY.md) — Kebijakan keamanan & privasi
- [CONTRIBUTING.md](CONTRIBUTING.md) — Panduan kontribusi
- [LICENSE](LICENSE) — Lisensi MIT
