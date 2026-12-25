# Kebijakan Keamanan & Privasi

## Prinsip Privasi
- **Tidak meminta atau menyimpan password akun `belajar.id`.** Ekstensi hanya membaca sesi login yang sudah aktif di browser pengguna.
- **100% lokal di perangkat pengguna.** Metadata tugas, relasi materi, catatan, draf, dan teks PDF hasil ekstraksi disimpan di `IndexedDB` browser.
- **Gemini API Key (opsional)** hanya disimpan di `chrome.storage.local` milik pengguna dan dikirim lewat header `x-goog-api-key` hanya ke `https://generativelanguage.googleapis.com` saat fitur AI dijalankan secara manual.
- **Cek update otomatis** hanya melakukan permintaan `GET` statis ke URL JSON manifest tanpa mengirim data pengguna.
- **Tidak ada auto-submit.** Penyisipan draf ke editor Canvas selalu meminta tinjauan & klik Submit manual dari pengguna.

## Hardening MV3
- Content script dibatasi hanya pada `lms.guru.kemendikdasmen.go.id` dan `lms-lti.guru.kemendikdasmen.go.id`.
- Service worker memvalidasi `sender.id`, asal pesan (`!sender.tab` untuk aksi sensitif), skema `https:` + allowlist host unduhan, serta sanitasi anti path traversal pada nama file.
- Tidak membuka `web_accessible_resources` ke `<all_urls>`.

## Melaporkan Celah Keamanan
Jika Anda menemukan celah keamanan, **jangan** mempublikasikan kredensial atau payload sensitif di Issue publik. Silakan hubungi pengelola repositori melalui GitHub Security Advisory atau kontak langsung pemilik repo (`@dewanda24`).
