# Panduan Deploy & Ringkasan Rilis — v1.5.6

Dokumen ini merangkum perubahan utama hingga **v1.5.6** dan langkah deploy untuk build **`user/`** serta **`admin/`**.

## Ringkasan v1.5.6 (Deteksi Libur BEI Hybrid JSON Tahunan)
* **Deteksi Otomatis Hari Libur BEI (`shared/js/idx-holidays.js` & `shared/data/holidays/2023–2027.json`):** Menggunakan pendekatan *hybrid* JSON tahunan (hydrate sinkron dari `localStorage`, TTL cache 24 jam, dukungan opsional `CONFIG.IDX_HOLIDAYS_API_URL`, serta fallback otomatis ke snapshot lokal offline-safe bebas CORS).
* **Status & Countdown Akurat (`shared/js/utils.js`):** `getIdxMarketStatus()` menampilkan status **`IDX Libur`** saat hari libur nasional/cuti bersama, dan `getIdxSessionScheduleInfo()` menghitung mundur ke hari bursa berikutnya melewati akhir pekan & libur beruntun (termasuk `2027-01-01`).
* **Penyelarasan Versi `1.5.6`:** Menyelaraskan teks versi fallback di `package.json`, seluruh HTML `user`/`admin`, `screener.js`, `disclaimer.js`, `tour.js`, `sw.js` (`dti-shell-v1.5.6-r5`), serta dokumentasi.

## Ringkasan v1.4.0 (Stock Screener Teknikal IDX)
* **Halaman Baru `./screener` (`user/` & `admin/`):** Menambahkan modul `screener.html`, `css/screener.css`, `js/idx-universe.js`, `js/technicals.js`, `js/screener-firebase.js`, dan `js/screener.js` dengan timeframe `15m`, `1H`, `1D`, dan `1W`.
* **Alur Data Firestore:** Admin memindai batch emiten (LQ45 / IDX80 / Custom) lalu menyimpan snapshot ke koleksi `screener_snapshot`; User membaca secara *real-time* (*read-only*).
* **Navigasi & PWA:** Tombol **Screener** (`./screener`) tersedia di header seluruh halaman utama beserta shortcut PWA **`Stock Screener IDX`** di `manifest.webmanifest`.
* **Stabilitas & Keamanan:** Perbaikan validasi numerik `calcFisherSeries` & `isLastBarFinal`, validasi rentang `period1`/`period2` & reset loader chart di `api.js`, timeout/retry/validasi JSON di `yahoo-proxy.js`, pembersihan overlay chart saat reset, serta sanitasi injeksi formula pada ekspor CSV screener.

## Pembaruan Interaksi Chart Screener, Logo Bulat & GitHub Ready (`r5`)
* **Interaksi Chart (`shared/js/screener-chart-ux.js`):** Geser bebas vertikal/horizontal, deteksi drag & double-click sumbu harga kanan, menu klik-kanan (`Reset chart view`, `Copy price`, toggle `Auto-scale harga`, `Muat ulang chart`), tombol pill **Reset view**, pintasan `Alt+R`, guard kursor `is-panning` (cek `e.buttons` & `window.blur`), serta penguncian interaksi saat overlay `#scChartState` aktif.
* **Styling & Cache (`shared/css/screener.css`, `shared/sw.js`):** Logo emiten di tabel screener (`.sc-logo-sm` & `.sc-logo-sm img`) diseragamkan menjadi lingkaran (`border-radius: 50%`, `padding: 3px`), fallback warna solid `var(--bg-card)` sebelum `color-mix(...)` pada pill reset, `max-height`/`overflow-y` pada menu konteks untuk layar pendek, dan bump `CACHE_NAME` ke `dti-shell-v1.5.6-r5`.
* **Baseline Integritas (`baseline.sha256`, `verify.mjs`):** Seluruh hash SHA-256 diperbarui mengikuti seluruh output `dist/user` & `dist/admin` terbaru (`npm run verify` → 89/89 file identik).
* **GitHub Ready (`.gitignore`, `.github/workflows/`):** Menambahkan `_site/` ke `.gitignore`; workflow `pages.yml` otomatis membangun `dist/user` ke `/` dan `dist/admin` ke `/admin/` lengkap dengan `.nojekyll`, sementara `hitat-tests.yml` memvalidasi sintaks Python/Bash/Node.js.

## Pembaruan Patch Stabilitas (`r6`)
* **Mapping Idea Updates (`shared/js/idea-updates.js`):** Menambahkan validasi batas ukuran dokumen Firestore (`1 MiB`) & total batch (`9,5 MiB`) sebelum koneksi, properti `retry: null` pada state awal `active`, guard anti-submit ganda (`save.disabled`), pengecekan `ctx === active` di `finally`, serta pesan error validasi spesifik di `saveGallery()` dan `form.onsubmit`.
* **Evaluasi Sinyal & AutoBEP (`shared/js/utils.js`):** Menyelaraskan prioritas `parseStartTimestampSec` (`StartDate` → `Period` → `createdAt`), mencegah kebocoran `hitTargetsMap` pasca-SL dengan pencatatan kronologis (`seedHitTargetsChronologically`), memindahkan `nextTarget`/`distanceToTpPct` ke dalam `buildExtras`, mematikan `autoBepActive` pada hasil `Hit Stoploss` non-BEP, serta membersihkan `IDX_HOLIDAY_SOURCE_LABEL` dan komentar `'Hit Stoploss'`.
* **Stock Screener Admin & User (`apps/admin/js/screener.js`, `apps/user/js/screener.js`):** Guard `PointerEvent` pada `openAuthModal`, parameter durasi opsional `showToast(message, durationMs = 2900)`, penyeragaman helper `FLAG_DEFS`, konsistensi otorisasi `isScreenerAdminAuthed()`, serta guard `scanRunSeq` pasca-logout agar cache/UI tidak tertimpa.
* **Service Worker & GitHub Ready (`shared/sw.js`, `baseline.sha256`, `.gitignore`, `.github/workflows/`):** Bump `CACHE_NAME` ke `dti-shell-v1.5.6-r6`, sinkronisasi ulang seluruh hash `baseline.sha256`, serta kelengkapan workflow GitHub Pages (`pages.yml`) dan verifikasi sintaks (`hitat-tests.yml`).

## Checklist Deploy Wajib
1. **Build Frontend**
   ```bash
   npm run build
   ```
   Upload/deploy output `dist/user` untuk dashboard User dan `dist/admin` untuk dashboard Admin (atau biarkan GitHub Actions / Cloudflare Pages membangun otomatis).
2. **Publish `firestore.rules`**
   Tempel isi `apps/admin/firestore.rules` ke **Firebase Console → Firestore Database → Rules**, lalu klik **Publish**. Pastikan koleksi `screener_snapshot` memiliki aturan:
   ```text
   match /screener_snapshot/{docId} {
     allow read: if true;
     allow write: if isAdmin();
   }
   ```
3. **Deploy Cloudflare Worker Proxy**
   Salin isi terbaru `shared/worker/yahoo-proxy.js` ke Cloudflare Worker Anda (`dti-yahoo-proxy`) lalu klik **Deploy** agar timeout, retry `403/429/5xx`, validasi `period1`/`period2`, dan cek `Content-Type` JSON aktif.
4. **Refresh PWA**
   Lakukan *hard refresh* (`Ctrl+F5`) atau tekan tombol **Cek Update → Muat Ulang** di footer aplikasi. Pastikan domain Admin terdaftar di **Firebase Auth → Authorized domains**.

## Riwayat Singkat Versi Sebelumnya
* **v1.3.1:** Nama PWA **`Folk Trader Application`** (User) / **`Dashboard FTA`** (Admin) dan pembaruan Service Worker manual tanpa auto-reload.
* **v1.3.0:** Update status TP/SL manual pada **Mapping Idea** serta opsi `Auto-Cek TP/SL` per ide (mode konfirmasi Admin).
* **v1.2.0:** Clean URL tanpa `.html` (`./`, `./kalkulator`, `./mappingidea`, `./screener`).
* **v1.1.0:** Popup **Disclaimer** otomatis & tombol akses ulang di footer/header.
* **v1.0.0:** Sumber tunggal `CONFIG.APP_VERSION` dan footer seragam di seluruh halaman.
* **v32.x:** Fondasi sinyal IDX/global, **AutoBEP / Trailing Breakeven**, **Multi-Buy**, **Portfolio Heat**, **R-Multiple & Rekap Bulanan**, **Sinyal Pribadi Lokal** (User), serta revamp UI **Mapping Idea** & **Login Admin Firebase**.
