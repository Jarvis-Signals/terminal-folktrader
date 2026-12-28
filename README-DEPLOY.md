# Daily Trading Ideas — Folk Trader v1.4.0 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v1.4.0 (Stock Screener Teknikal IDX)
1. **Halaman Baru `./screener` (`user/` & `admin/`)**
   - Menambahkan 6 file modul baru di `user/` dan `admin/`: `screener.html`, `css/screener.css`, `js/idx-universe.js`, `js/technicals.js`, `js/screener-firebase.js`, dan `js/screener.js`.
   - Mendukung timeframe `15m`, `1H`, `1D`, dan `1W` melalui Cloudflare Worker Yahoo Finance proxy yang sama (`worker/yahoo-proxy.js` **tidak berubah**).
   - **Admin** dapat memindai batch emiten (LQ45 / IDX80 / Custom) dan menyimpan snapshot serta daftar emiten (`universe_config`) ke Cloud Firestore; **User** membaca secara *real-time* (read-only).
2. **Integrasi Navigasi, PWA & Versi**
   - Menambahkan tombol navigasi **Screener** (`#screenerLinkBtn`, `href="./screener"`) di header `index`, `mappingidea`, dan `kalkulator` (build `user/` & `admin/`).
   - Menambahkan shortcut PWA **`Stock Screener IDX`** (`./screener`) di `user/manifest.webmanifest` dan `admin/manifest.webmanifest` (nama PWA tetap **`Folk Trader Application`** untuk User dan **`Dashboard FTA`** untuk Admin).
   - `user/sw.js` & `admin/sw.js`: menaikkan `CACHE_NAME` ke `'dti-shell-v1.4.0'`, mendaftarkan seluruh 6 aset Screener ke `CORE_ASSETS`, dan menambah fallback navigasi offline `/screener` → `./screener`.
   - `CONFIG.APP_VERSION` dinaikkan ke `'1.4.0'` dan `CONFIG.FIREBASE_SCREENER_COLLECTION: 'screener_snapshot'` ditambahkan; `CONFIG.DISCLAIMER_VERSION` tetap `'1.0'`.
3. **Wajib Publish Ulang `admin/firestore.rules`**
   - Menambahkan aturan koleksi baru `match /screener_snapshot/{docId}` (`allow read: if true; allow write: if isAdmin();`) tanpa mengubah aturan `signals`, `recap`, dan `global_ideas`.
   - Tempel isi `admin/firestore.rules` terbaru ke **Firebase Console → Firestore Database → Rules**, lalu klik **Publish**.

---

### Riwayat Sebelumnya: v1.3.1

## Ringkasan Pembaruan v1.3.1 (Nama PWA Baru + Update Manual Tanpa Auto-Reload)
1. **Nama PWA Saat Instalasi**
   - **Build `user/`**: `name`, `short_name` (`user/manifest.webmanifest`), `apple-mobile-web-app-title`, dan `application-name` diubah menjadi **`Folk Trader Application`**.
   - **Build `admin/`**: `name`, `short_name` (`admin/manifest.webmanifest`), `apple-mobile-web-app-title`, dan `application-name` diubah menjadi **`Dashboard FTA`**.
   - `id`, `start_url`, dan `scope` tetap `'./'` agar kompatibel dengan instalasi sebelumnya (untuk menyegarkan label pada perangkat yang sudah terpasang, hapus lalu pasang ulang shortcut PWA bila browser belum menyinkronkan manifest).
2. **Perbaikan PWA Restart / Reload Sendiri (Full Manual Update)**
   - **`user/sw.js` & `admin/sw.js`**: menghapus `.then(() => self.skipWaiting())` dari event `install` agar Service Worker baru berhenti di status `waiting` (tidak langsung memicu `activate` + `clients.claim()`), serta menaikkan `CACHE_NAME` ke `'dti-shell-v1.3.1'`.
   - **`user/js/pwa.js` & `admin/js/pwa.js`**: `controllerchange` kini **hanya** me-reload tab tempat user/admin menekan tombol **Muat Ulang** (`userRequestedUpdate`), mengabaikan instalasi pertama, tidak memaksa tab lain ikut reload (hanya menampilkan banner pemberitahuan), memakai `updateViaCache: 'none'`, dan mengecek update secara senyap saat tab aktif kembali (cooldown 30 menit, tanpa auto-reload).
   - **Integrasi Penuh Subhalaman (`kalkulator.html` & `mappingidea.html`)**: menyematkan `#updateBanner` + tombol **`Cek Update`** di footer pada seluruh 6 halaman (`index`, `kalkulator`, `mappingidea` untuk `user/` & `admin/`), menghubungkan `calculator.js` via dynamic `import('./pwa.js')`, serta mengimpor `initPWA` di `mapping-idea.js` lengkap dengan callback `onBannerChange: syncStickyOffset`.
   - **Versi & Konfigurasi**: `CONFIG.APP_VERSION` dinaikkan ke `'1.3.1'`; `CONFIG.DISCLAIMER_VERSION` tetap `'1.0'`. `admin/firestore.rules` dan `worker/yahoo-proxy.js` **tidak berubah**.

---

### Riwayat Sebelumnya: v1.3.0

## Ringkasan Pembaruan v1.3.0 (Update Status TP/SL Mapping Idea + Auto-Cek Per Ide)
1. **Update Status Manual Mapping Idea (User & Admin)**
   - Menambahkan dukungan field baru pada koleksi `global_ideas` (backward-compatible tanpa ubah/deploy ulang `admin/firestore.rules`):
     - `status` (`Active`, `Target Hit`, `Stoploss Hit`, `BE`, `Invalid`) — default `'Active'` untuk dokumen lama.
     - `outcomePrice`, `outcomeNote`, `outcomeSource` (`manual` / `auto_confirmed`), `closedAtMs`.
     - `autoTrack` (default `false`), `yahooSymbol`, `autoCheckFromMs`.
   - Admin dapat memperbarui status langsung dari modal **Edit Ide** maupun tombol cepat **Update Status** di kartu feed & halaman detail (`#miOutcomeModal` menggunakan `updateGlobalIdeaOutcome()` via `updateDoc` parsial agar tidak mengunggah ulang `imageDataUrl`).
2. **Toggle `Auto-Cek TP/SL` Per Ide (Default `OFF`) + Mode Konfirmasi Admin**
   - Di dalam modal Composer Admin (`Level Trading, Status Hasil & Auto-Cek TP/SL`), tersedia saklar **`Auto-Cek TP/SL (Yahoo Finance)`** per ide dengan default **`OFF`**, input `yahooSymbol` valid tanpa `/` (regex proxy `^[A-Z0-9^._=-]{1,20}$`), tombol **Saran** otomatis (dengan peringatan khusus Komoditas spot vs futures), dan otomatis nonaktif untuk bias `Neutral`.
   - Saat Admin membuka halaman Mapping Idea (setelah login & `YAHOO_PROXY_URL` aktif), sistem memeriksa ide aktif berstatus `autoTrack: true` secara berkelompok per simbol unik (hemat kuota proxy) dan **tidak menimpa status otomatis**—melainkan menampilkan **banner konfirmasi** (`Konfirmasi Hit TP/SL`, `Ubah Manual`, `Abaikan` untuk sesi ini).
   - Tersedia **saklar global Admin** (`localStorage`) dan tombol **`Cek Sekarang`** untuk menjeda atau menjalankan pengecekan manual kapan saja.
   - Status manual selalu menang: begitu ide tidak lagi `Active`, pengecekan otomatis langsung berhenti.
3. **Tampilan User & Statistik Winrate**
   - Badge status (`HIT TP`, `HIT SL`, `BE`, `INVALID`, `ACTIVE` + indikator `Auto-cek aktif`) tampil di kartu feed, detail view, publikasi terkait, dan ringkasan salin.
   - Menambahkan filter dropdown status (`#miStatusSelect`), node riwayat hasil evaluasi di timeline detail, serta statistik klik cepat **TP / SL / BE / Winrate (`TP / (TP + SL)`)** di hero (`#miOutcomeStats`).
4. **Versi & Service Worker**
   - `CONFIG.APP_VERSION` dinaikkan ke `'1.3.0'`; `CONFIG.DISCLAIMER_VERSION` tetap `'1.0'`.
   - `CACHE_NAME` di `user/sw.js` dan `admin/sw.js` dinaikkan ke `'dti-shell-v1.3.0'` (`./js/api.js` sudah terdaftar di `CORE_ASSETS`).
   - `admin/firestore.rules` dan `worker/yahoo-proxy.js` **tidak perlu diubah atau di-deploy ulang**.

---

### Riwayat Sebelumnya: v1.2.0

## Ringkasan Pembaruan v1.2.0 (Clean URL untuk GitHub → Cloudflare)
1. **URL Bersih Tanpa `.html` (Struktur File Tetap di Root)**
   - File `index.html`, `kalkulator.html`, dan `mappingidea.html` tetap berada di root agar path aset (`./css/`, `./js/`, `./assets/`, `./icons/`) dan dynamic `import()` tetap aman.
   - Seluruh tautan internal di `index.html`, `kalkulator.html`, `mappingidea.html`, `js/app.js`, `js/mapping-idea.js`, dan `manifest.webmanifest` (build `user/` & `admin/`) diubah menjadi `./`, `./kalkulator`, dan `./mappingidea`.
   - Query string & hash (`?ticker=...`, `#money-management`, `?idea=...&cat=...`) tetap utuh dan share/deep link otomatis menghasilkan URL tanpa `.html`.
2. **Service Worker (`user/sw.js`, `admin/sw.js`)**
   - `CACHE_NAME` dinaikkan ke `'dti-shell-v1.2.0'` agar cache versi lama dibersihkan otomatis saat `activate`.
   - `CORE_ASSETS` diperbarui ke `'./'`, `'./kalkulator'`, dan `'./mappingidea'` (tanpa duplikasi `'./index.html'` maupun redirect ekstra saat install di Cloudflare).
   - Fallback offline navigasi kini menangani `/kalkulator` (`./kalkulator`), `/mappingidea` (`./mappingidea`), dan halaman utama (`./`), serta tetap meneruskan redirect lama (`*.html` → clean URL) lewat `redirect: 'manual'`.
3. **Catatan Deploy GitHub → Cloudflare (Pages / Workers Static Assets)**
   - **Jangan** menambahkan rule rewrite `200` dari `/kalkulator` → `/kalkulator.html` di `_redirects` agar tidak bentrok / redirect loop dengan fitur clean URL bawaan Cloudflare.
   - Pastikan file `.nojekyll` tetap dipertahankan. Tidak ada `wrangler.toml` tambahan di ZIP agar tidak menimpa konfigurasi dashboard Cloudflare Anda.
   - `CONFIG.APP_VERSION` dinaikkan ke `'1.2.0'`; `CONFIG.DISCLAIMER_VERSION` tetap `'1.0'`.

---

### Riwayat Sebelumnya: v1.1.0

## Ringkasan Pembaruan v1.1.0 (Popup Disclaimer Otomatis saat Buka App/Web)
1. **Modul Tunggal Disclaimer (`user/js/disclaimer.js`, `admin/js/disclaimer.js`)**
   - Popup disclaimer keuangan & trading tampil otomatis saat pengguna membuka app/web (`index.html`, `mappingidea.html`, maupun `kalkulator.html`).
   - Menyajikan 4 poin utama: *Bukan Nasihat Keuangan*, *Risiko Pasar & Kerugian Modal*, *Indikasi & Keterlambatan Data (Yahoo Finance)*, serta *Tanggung Jawab Mandiri (DYOR)*.
   - Dilengkapi checkbox **"Jangan tampilkan lagi di perangkat ini"** (tersimpan di `localStorage` kunci `dti_disclaimer_ack_version` sesuai `CONFIG.DISCLAIMER_VERSION: '1.0'`), serta penanda sesi (`sessionStorage` kunci `dti_disclaimer_session_ack`) agar perpindahan antarhalaman dalam satu tab tidak mengulang popup.
   - Saat auto-gate pertama, klik backdrop tidak menutup popup secara tidak sengaja (muncul animasi nudge halus), sedangkan saat dibuka manual tombol `×`, backdrop, dan `Escape` menutup tanpa mengubah preferensi permanen.
2. **Akses Ulang Disclaimer & Konsistensi UI**
   - Menambahkan tautan **`Disclaimer`** pada `<footer class="widget-footer">` di seluruh 6 halaman (`index.html`, `kalkulator.html`, `mappingidea.html` untuk build `user/` & `admin/`).
   - Menambahkan tombol ikon peringatan (`#disclaimerBtn`) di header `kalkulator.html` (User & Admin).
   - Styling `.modal-backdrop--disclaimer` & `.disclaimer-modal` di `styles.css` mendukung penuh **Dark & Light Mode**, layout header/footer tetap + body scrollable untuk layar ponsel pendek, `z-index: 115`, serta `prefers-reduced-motion`.
3. **Penomoran Versi & Service Worker**
   - `CONFIG.APP_VERSION` dinaikkan ke `'1.1.0'`, ditambahkan `CONFIG.DISCLAIMER_VERSION: '1.0'` & `STORAGE_KEYS.disclaimerAck`.
   - `CACHE_NAME` pada `user/sw.js` dan `admin/sw.js` dinaikkan ke `'dti-shell-v1.1.0'` dengan `'./js/disclaimer.js'` terdaftar di `CORE_ASSETS`.

---

### Riwayat Sebelumnya: v1.0.0

## Ringkasan Pembaruan v1.0.0 (Penomoran Versi Rilis & Footer Mapping Idea)
1. **Sumber Tunggal Versi Aplikasi (`user/js/config.js`, `admin/js/config.js`)**
   - Menambahkan `CONFIG.APP_VERSION: '1.0.0'` sebagai sumber tunggal versi di UI **User** maupun **Admin**.
   - `FIREBASE_SDK_VERSION` (`10.14.1`), `BACKUP_FORMAT_VERSION` (`v33`), dan kompatibilitas Apps Script (`v19`) tidak diubah.
   - `exportUserLocalSignalsJson()` di `user/js/app.js` & `admin/js/app.js` kini memakai `CONFIG.APP_VERSION` secara dinamis.
2. **Footer Seragam + Badge Versi `v1.0.0` di Semua Halaman**
   - Menambahkan `<footer class="widget-footer">` yang sama persis ke `user/mappingidea.html` dan `admin/mappingidea.html` (sebelum `</main>`), menyamai `index.html` dan `kalkulator.html`.
   - Menampilkan badge pill `v1.0.0` (`data-app-version`) di footer seluruh 6 halaman (`index.html`, `kalkulator.html`, `mappingidea.html` untuk build `user/` & `admin/`).
   - Gaya `.footer-sep-dot` & `.footer-version` di `user/css/styles.css` dan `admin/css/styles.css` otomatis mengikuti tema **Dark & Light Mode**.
3. **Tampilan Versi Khusus UI Admin**
   - Menambahkan sel **Versi** (`#fbAppVersionText`) di `#fbStatusBox` pada `admin/index.html` dan menyesuaikan `.fb-status-meta-grid` menjadi 3 kolom (tetap 1 kolom di layar `<= 520px`).
   - Menampilkan `v1.0.0` pada `.tv-auth-footer` di modal login `admin/index.html` dan `admin/mappingidea.html`.
4. **Sinkronisasi Otomatis dari `CONFIG.APP_VERSION`**
   - Menambahkan helper `applyAppVersion()` pada `app.js` & `mapping-idea.js` (User & Admin, termasuk impor `CONFIG` di `user/js/mapping-idea.js`) serta `syncAppVersion()` via dynamic `import('./config.js')` di `calculator.js`.
5. **Service Worker (`user/sw.js`, `admin/sw.js`)**
   - `CACHE_NAME` diperbarui menjadi `'dti-shell-v1.0.0'` di kedua build agar cache lama (`v75`/`v76`) dibersihkan otomatis saat `activate`.

---

### Riwayat Sebelumnya: v32.31 (Revamp UI Login Admin)

## Ringkasan Pembaruan v32.31 (Revamp UI Login Admin)
1. **Desain Login Admin Bergaya TradingView (`admin/css/styles.css`, `admin/mappingidea.html`, `admin/index.html`)**
   - Komponen terpadu `.tv-auth-*` untuk modal login di **kedua halaman admin** (`admin/index.html` saat belum login dan `admin/mappingidea.html`):
     - Header 3 kolom: tombol **Kembali** (saat di tampilan reset password), logo & wordmark **Folk Trader** di tengah, dan tombol **Tutup (`×`)**.
     - Form bersih berfokus tinggi: input **Email Admin** & **Password** (`46px`, fokus ring halus), tombol **lihat/sembunyikan password** (ikon mata interaktif), tautan **Lupa password atau tidak bisa masuk?**, checkbox kustom **Ingat saya**, tombol utama kontras tinggi (**Masuk** + spinner loading), serta banner peringatan/sukses inline.
     - Footer jujur khusus admin: `Akses khusus Admin Folk Trader · Firebase Auth`.
   - Mendukung penuh **Dark & Light Mode** otomatis mengikuti tema aplikasi, mobile responsif (`≤ 440px`), dan `prefers-reduced-motion`.
2. **Fitur Autentikasi Nyata Terintegrasi (`admin/js/firebase-client.js`, `admin/js/mapping-idea-firebase.js`, `admin/js/app.js`, `admin/js/mapping-idea.js`)**
   - Checkbox **Ingat saya** terhubung ke `setPersistence` Firebase Auth (`browserLocalPersistence` saat dicentang, `browserSessionPersistence` saat tidak dicentang).
   - Alur **Reset password** nyata terhubung ke `sendPasswordResetEmail` Firebase Auth (dengan tombol kembali `<` di header dan email otomatis terisi dari kolom login).
   - Mapping pesan error Firebase Auth berbahasa Indonesia (`auth/invalid-credential`, `auth/wrong-password`, `auth/invalid-email`, `auth/missing-email`, `auth/user-disabled`, `auth/too-many-requests`, `auth/unauthorized-domain`, `auth/network-request-failed`).
   - Tampilan **Admin Aktif** baru pada `#miAuthModal` (avatar inisial + status dot hijau, badge `Admin Aktif`, email, UID + tombol **Salin**, dan tombol **Logout Admin**). Panel penuh **Panel Admin Firebase** (status box, migrasi Sheets→Firestore, sync recap, export/import CSV & JSON, logout) di `admin/index.html` tetap utuh saat admin sudah login.
3. **File Lain Tidak Diubah**
   - Seluruh folder **`user/`** tetap byte-for-byte sama seperti v32.30 (`user/sw.js` tetap `dti-shell-v75`).
   - `admin/css/mapping-idea.css`, `admin/js/config.js`, dan `admin/firestore.rules` tidak diubah.
4. **Service Worker (`admin/sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v75` ke **`dti-shell-v76`**.

---

# Daily Trading Ideas — Folk Trader v32.30 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v32.30 (Sinkronisasi Revamp Mapping Idea ke `admin/`)
1. **Revamp Mapping Idea Disinkronkan ke `admin/` (`admin/mappingidea.html`, `admin/css/mapping-idea.css`, `admin/js/mapping-idea.js`)**
   - Mengadopsi penuh tampilan & fitur revamp TradingView-inspired dari `user/` (v32.29): feed grid 1/2/3 kolom responsif, ringkasan bias interaktif di hero, tab **`Tersimpan`**, tombol clear pencarian, urutan (`Terbaru` / `Baru Diperbarui`), skeleton loading, placeholder chart SVG, **Halaman Detail Publikasi (`?idea=<id>`)** dengan routing `pushState`/`popstate`, kartu **Trading Plan** otomatis `%` & `R:R`, timeline `Analisa Utama`/`Diperbarui`, sidebar profil/tag/publikasi terkait, serta **Lightbox zoom 2×**.
2. **Fitur Admin Tetap Utuh & Terintegrasi Penuh**
   - Tombol **Login Admin Firebase** (`#miAdminAuthBtn`) & **Tombol `+`** (`#miOpenComposerBtn`) tetap berada di header (khusus `ADMIN_MODE: true`).
   - **Modal Composer** (`#miComposerModal`) lengkap dengan toolbar Markdown, drag & drop / paste / unggah foto chart dengan kompresi WebP/JPEG otomatis, preview ukuran, dan detail level Entry/TP/SL tetap utuh.
   - **Modal Login Admin Firebase** (`#miAuthModal`) beserta tombol **Edit** dan **Hapus** kini aktif di **kartu Feed** maupun **halaman Detail Publikasi** saat admin login (dengan sinkronisasi otomatis via `renderView()` dan konfirmasi hapus; hapus dari detail otomatis kembali ke feed).
   - Prioritas tombol `Escape`: Lightbox → Composer → Login Admin → Tutup Detail. Stacking `z-index` Lightbox (`120`) berada di atas modal standar (`100`).
3. **File Lain Tidak Diubah**
   - Seluruh isi folder **`user/`** tetap byte-for-byte sama seperti v32.29 (`user/sw.js` tetap `dti-shell-v75`).
   - `admin/js/config.js`, `admin/js/mapping-idea-firebase.js`, `admin/css/styles.css`, dan `admin/firestore.rules` tidak diubah.
4. **Service Worker (`admin/sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v74` ke **`dti-shell-v75`** agar sinkron dengan `user/sw.js`.

---

# Daily Trading Ideas — Folk Trader v32.29 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v32.29 (Revamp Mapping Idea Khusus User — Inspirasi TradingView)
1. **Revamp Feed Kartu `user/mappingidea.html` (Inspirasi TradingView Idea Card)**
   - Urutan hierarki baru: **Judul (2 baris)** → **Ringkasan bersih tanpa simbol Markdown mentah (3 baris)** → **Preview chart 16:9 rounded** dengan overlay sudut *logo/monogram ticker*, *ikon arah strategi* (`↗ Bullish`, `↘ Bearish`, `→ Neutral`), label ticker & kategori, serta tombol *Zoom* cepat → **Strip ringkas Entry/TP/SL & R:R (opsional)** → **Footer** (`oleh Folk Trader`, waktu relatif `Diperbarui/Dipublikasikan ... lalu` dengan tooltip WIB eksak, tombol **Bookmark lokal**, dan **Salin Tautan**).
   - Grid responsif **1 kolom (mobile) → 2 kolom (tablet) → 3 kolom (desktop)** dengan alignment horizontal rata antar kartu, **skeleton shimmer loading**, placeholder chart vektor SVG untuk ide tanpa gambar, **ringkasan jumlah bias interaktif** di hero, tab **`Tersimpan`** (`localStorage`), tombol clear pencarian, dan filter urutan (`Terbaru` / `Baru Diperbarui`).
2. **Halaman Detail Publikasi Baru (`?idea=<id>`) (Inspirasi TradingView Publication View)**
   - Navigasi URL nyata (`pushState` / `popstate` tombol Back/Forward browser) menuju halaman baca penuh: bar meta atas (logo instrumen, kategori, badge bias, waktu relatif), judul besar `h1`, stage chart penuh **`object-fit: contain`** (tidak terpotong) dengan **Lightbox zoom 2×**, bar aksi (**Simpan**, **Salin Tautan**, **Salin Ringkasan**, **Bagikan**), kartu **Trading Plan** otomatis hitung % & R:R, **timeline publikasi & pembaruan**, format Markdown lengkap + highlight `$CASHTAG` & baris `Entry/TP/SL`.
   - Sidebar kanan (sticky desktop, stack mobile): **Profil Folk Trader**, **Tag interaktif**, **Publikasi terkait** (relevansi ticker/kategori), dan **Disclaimer**.
3. **Build `admin/` Tidak Diubah**
   - Seluruh perubahan revamp hanya diterapkan pada folder **`user/`** (`mappingidea.html`, `css/mapping-idea.css`, `js/mapping-idea.js`, `sw.js`). Modal composer/login admin yang tidak terpakai juga dibersihkan dari HTML `user/`.
4. **Service Worker (`user/sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v74` ke **`dti-shell-v75`** (khusus `user/sw.js`; `admin/sw.js` tetap `dti-shell-v74`).

---

# Daily Trading Ideas — Folk Trader v32.28 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v32.28 (Perbaikan ReferenceError `mode` di Rekap Bulanan)
1. **Fix `ReferenceError: mode is not defined` (`app.js:1645`)**
   - Pada `renderWinratePanel()` bagian **Rekap Bulanan**, mengganti `const isCompound = mode === 'compound';` menjadi `const isCompound = isCompoundMode;` (menggunakan variabel `isCompoundMode` yang sudah dideklarasikan dari `getPerfCalcMode()` di bagian atas fungsi) pada build `admin/js/app.js` dan `user/js/app.js`.
   - Mencegah crash saat render Winrate Panel ketika sudah ada sinyal closed (`init` → `refreshData` → `renderIdeas` → `renderWinratePanel` maupun saat submit/update sinyal).
2. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v73` ke **`dti-shell-v74`** pada `admin/sw.js` dan `user/sw.js`.

---

# Daily Trading Ideas — Folk Trader v32.27 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v32.27 (Hapus Menu Mapping IDX)
1. **Menu `Mapping IDX` Dihapus**
   - Menghapus tombol tautan **`Mapping IDX`** (`./mappingidea.html?cat=IDX`) dari header `index.html` (pada build `admin/` dan `user/`).
   - Menu **`Mapping Idea`** (`./mappingidea.html`) dan **`Kalkulator`** (`./kalkulator.html`) tetap tersedia.
2. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v72` ke **`dti-shell-v73`**.

---

# Daily Trading Ideas — Folk Trader v32.26 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v32.26 (Kembalikan Menu Kalkulator)
1. **Menu `Kalkulator` Dikembalikan**
   - Menambahkan kembali tombol tautan **`Kalkulator`** (`./kalkulator.html`) di header `index.html` dan `mappingidea.html` (pada build `admin/` dan `user/`).
   - Menu **`Mapping IDX`** (`./mappingidea.html?cat=IDX`) dan **`Mapping Idea`** (`./mappingidea.html`) tetap tersedia.
2. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v71` ke **`dti-shell-v72`**.

---

# Daily Trading Ideas — Folk Trader v32.25 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v32.25 (Mapping Idea, Mapping Khusus IDX & Revamp UI)
1. **Rename `globalideas.html` → `mappingidea.html` (Label: `Mapping Idea`)**
   - Mengganti seluruh penamaan Global Ideas menjadi **Mapping Idea** (`mappingidea.html`, `css/mapping-idea.css`, `js/mapping-idea.js`, `js/mapping-idea-firebase.js`).
   - Tetap memakai koleksi Cloud Firestore `global_ideas` yang sudah ada agar data & Rules Firebase tidak perlu diubah.
2. **Menu Baru `Mapping Khusus IDX`**
   - Menambahkan tombol navigasi **`Mapping IDX`** (`./mappingidea.html?cat=IDX`) di header `index.html` yang langsung membuka Mapping Idea dengan filter kategori **IDX**.
   - Menambahkan filter chip **IDX** dan opsi kategori **IDX (Saham)** di modal composer **Publikasikan Ide**.
3. **Menghilangkan Tautan `Kalkulator`**
   - Tautan ke `kalkulator.html` dihapus dari header `index.html` dan `mappingidea.html` agar navigasi lebih fokus dan bersih.
4. **Revamp Tampilan UI Lebih Fresh**
   - Menambahkan hero header dengan badge jumlah ide aktif, pill filter chips dengan shadow halus, rounded search/select, kartu ide bergaya editorial dengan efek *hover lift* dan bayangan lembut, serta tombol aksi yang lebih modern.
5. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v70` ke **`dti-shell-v71`**.

---

# Daily Trading Ideas — Folk Trader v32.24 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v32.24 (Fix Tombol `+` & Login Admin di Global Ideas)
1. **Fix `role-admin` di `js/global-ideas.js`**
   - Menambahkan fungsi `applyAdminMode()` agar `document.body.classList.add('role-admin')` aktif saat `CONFIG.ADMIN_MODE: true` (`admin/`). Sebelumnya aturan CSS `body:not(.role-admin) .admin-only { display: none !important; }` di `styles.css` menyembunyikan tombol **`+`**, tombol **Login Admin Firebase**, dan modal login meskipun atribut `hidden` sudah dihapus.
   - Di build `user/` (`ADMIN_MODE: false`), elemen `.admin-only` dan modal composer otomatis dibersihkan dari DOM sehingga tetap *read-only*.
2. **Perbaikan UX Composer**
   - Bagian **Level Trading Opsional (Entry / TP / SL)** otomatis terbuka saat mengedit ide yang memiliki nilai Entry/TP/SL, dan tertutup saat membuat ide baru.
   - Area dropzone foto mendukung akses keyboard (`Enter` / `Space`).
3. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v69` ke `dti-shell-v70` agar browser memuat ulang `js/global-ideas.js` terbaru.

---

# Daily Trading Ideas — Folk Trader v32.23 (Paket Deploy Gabungan)

## Ringkasan Pembaruan v32.23 (Halaman Global Ideas: Crypto, Forex & Komoditas)
1. **Halaman Baru `globalideas.html` (Menu: `Global`)**
   - Khusus analisa **Crypto**, **Forex**, dan **Komoditas** dengan filter chip kategori, filter bias (`Bullish` / `Bearish` / `Neutral`), dan pencarian cepat.
   - Kartu ide menampilkan **Foto Chart** (klik untuk zoom lightbox), **Kategori**, **Ticker/Pair**, **Bias**, **Judul**, **Deskripsi** (Markdown ringan aman anti-XSS), serta **Entry / TP / SL opsional** (hanya muncul bila diisi).
   - Mendukung tautan langsung `?idea=<id>` (tombol **Salin**).
2. **Composer "Publikasikan Ide" (Inspirasi TradingView — khusus Admin)**
   - Header **Publikasikan Ide**, input judul (`maxlength="64"`), toolbar format ringan (*Bold, Italic, Strike, Code, List, Blockquote, Link, Upload Foto, Simbol*).
   - Upload foto mendukung **Klik**, **Drag & Drop**, dan **Paste (`Ctrl+V`)** dengan kompresi otomatis `<canvas>` ke **WebP/JPEG** (~80–180 KB) untuk disimpan gratis sebagai Base64 di Cloud Firestore (`global_ideas`).
3. **Firebase Rules (`admin/firestore.rules`)**
   - Menambahkan aturan `match /global_ideas/{ideaId}` (`allow read: if true; allow write: if isAdmin();`). **Wajib di-publish ulang di Firebase Console → Firestore Database → Rules.**
4. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v68` ke `dti-shell-v69` dengan aset baru terdaftar di `CORE_ASSETS`.

---

# Daily Trading Ideas — Folk Trader v32.22 (Paket Deploy Gabungan)

Arsip ini berisi kedua build siap deploy dalam satu file ZIP:

- **`user/`** — Dashboard publik (*read-only*, `ADMIN_MODE: false`, `AUTO_SYNC_RECAP_ON_HIT: false`, `SHEET_ID` & `SHEET_WEBAPP_URL` kosong).
- **`admin/`** — Dashboard Admin (`ADMIN_MODE: true`, konfigurasi Sheets migrasi dipertahankan, dilengkapi `firestore.rules`).

## Ringkasan Pembaruan v32.22 (Revamp Jam, Sesi Bursa BEI & Modal Jadwal)
1. **Bar Status Kanan `.status-right.market-barbottom` (`index.html`, `css/styles.css`, `js/app.js`)**
   - Mengganti badge statis `IDX Tutup` menjadi tombol interaktif `#idxMarketBadge` (`.btn-session-market`) dengan ikon jam SVG solid (`currentColor` + cutout jarum `var(--bg-widget)`) yang membuka dialog jadwal bursa (`aria-haspopup="dialog"`, `aria-controls="idxSessionModal"`).
   - Mengubah `#lastUpdated` menjadi jam **WIB live ticking `HH:mm:ss`** dengan `font-variant-numeric: tabular-nums` (format titik dua `00:20:23`, independen dari timezone perangkat). Timestamp pembaruan data terakhir tetap tersimpan (`lastDataUpdateTs`), tampil di tooltip jam dan di dalam modal jadwal.
   - Menambahkan indikator titik koneksi `#marketSocketDot` (`.market-socket-dot` dengan pulse halus: hijau `live`, kuning `warn/demo`, merah `offline`, biru `connecting`) yang juga menampilkan status Login Admin Firebase di mode admin; titik duplikat di sisi kiri `.status-message .dot` disembunyikan agar bersih.
   - Timer `1s` otomatis jeda saat tab tidak aktif (`visibilitychange`) dan sinkron ulang seketika saat tab kembali terlihat.
2. **Modal Jadwal & Sesi Bursa BEI (`#idxSessionModal`) + Helper (`js/utils.js`)**
   - Menambahkan `getIdxSessionScheduleInfo(nowMs)` untuk menghitung jam WIB `HH:mm:ss`, tanggal Indonesia, jadwal sesi otomatis (`Senin–Kamis` vs `Jadwal Jumat`), highlight sesi aktif, serta hitung mundur (`countdown`) menuju transisi sesi berikutnya (termasuk loncat ke `Pre-Opening Senin` saat akhir pekan / setelah Jumat `16:15 WIB`).
   - Dialog mendukung penutupan lewat tombol X, klik backdrop, dan tombol `Escape`, serta pengembalian fokus ke `#idxMarketBadge`.
3. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v67` ke `dti-shell-v68`.

## Ringkasan Pembaruan v32.21 (Fix Add Signal Final + Revamp Auto BEP Switch Card)
1. **Perapian Modal Add / Edit / Clone Signal (`index.html`, `js/app.js`)**
   - Menjaga perbaikan bug rekursi `syncStatusLockUI()` dari `v32.20-v2` (tidak lagi memicu `RangeError: Maximum call stack size exceeded`).
   - Memindahkan pemanggilan `syncStatusLockUI()` ke tepat setelah assignment `lockEl.checked` dan menambahkan sinkronisasi ulang di `closeAddSignalModal()`.
   - Menambahkan `#addSignalSub` (`ADD_SIGNAL_SUB_ADMIN_HTML` / `ADD_SIGNAL_SUB_USER_LOCAL_HTML`) agar judul, subjudul, dan tombol simpan sesuai mode Admin vs User Sinyal Pribadi (Lokal).
2. **Revamp Switch Card `#inputAutoBEP` (`index.html`, `css/styles.css`, `js/app.js`)**
   - Mengubah checkbox Auto Breakeven menjadi Switch Card 3-state (`Perlu TP 2/3` / `Nonaktif` / `Aktif`) dengan aksen hijau (`--success`), `role="switch"`, `aria-checked`, `aria-disabled`, dan fallback `.is-checked` untuk browser tanpa `:has()`.
   - Mengisolasi selector `.status-lock-card:not(.auto-bep-card)` agar aksen kuning Kunci Status Manual tidak bocor ke kartu Auto BEP.
   - Memperkuat pengecekan `syncAutoBepAvailability()` agar hanya TP 2 / TP 3 bernilai angka positif yang mengaktifkan toggle, serta menyesuaikan kontras dark/light mode (`#0b0f19` thumb, `#047857` pill, `#b45309` hint di light mode).
   - Menambahkan listener `change` pada `#inputAutoBEP` dan pemanggilan `syncAutoBepBadge()` di `openEditSignalModal()` / `openCloneSignalModal()`.
3. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v66` ke `dti-shell-v67`.

## Ringkasan Pembaruan v32.20 (Revamp Toggle Kunci Status Manual)
1. **Switch Card `Kunci Status Manual` (`index.html`, `js/app.js`, `css/styles.css`)**
   - `#inputStatusLocked` direvamp menjadi kartu sakelar (`role="switch"`, `aria-checked`, badge `Otomatis` / `Terkunci`) yang selaras dengan tema gelap/terang.
   - Disinkronkan otomatis setiap kali modal Add/Edit/Clone dibuka atau form di-reset.
2. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v64` ke `dti-shell-v66`.

## Ringkasan Pembaruan v32.19 (Sinyal Pribadi Lokal Khusus User)
1. **Tambah / Edit / Hapus Sinyal Pribadi Lokal (`js/config.js`, `js/app.js`, `index.html`, `css/styles.css`)**
   - Diaktifkan lewat flag `ALLOW_USER_LOCAL_CUSTOM_SIGNALS: true` di **`user/js/config.js`** (`false` di `admin/js/config.js`), sehingga kode `app.js`, `index.html`, `styles.css`, dan `sw.js` tetap 100% identik antara `admin/` dan `user/`.
   - Disimpan terpisah di `localStorage` **`dti_user_custom_signals_v1`** — **tidak pernah** menulis ke Google Sheets atau Cloud Firestore.
   - Kartu sinyal pribadi menampilkan badge **`Pribadi`** serta tombol Edit (`✎`) dan Hapus (`✕`) khusus kartu tersebut saja.
2. **Statistik Resmi Tetap Murni secara Default**
   - Sinyal pribadi **dipisah** dari perhitungan `Winrate Performance`, `R-Multiple`, `Streak`, `Rekap Bulanan`, grafik performa kumulatif, dan `Portfolio Heat`.
   - Tersedia toggle **`Sertakan Pribadi di Statistik`** (disimpan di `localStorage` `dti_user_include_local_stats_v1`, default OFF) bagi user yang ingin menggabungkannya.
3. **Export / Import JSON Sinyal Pribadi (`index.html`, `js/app.js`, `css/styles.css`)**
   - Tombol **Export JSON** mengunduh backup `dti-sinyal-pribadi-YYYY-MM-DD.json`.
   - Tombol **Import JSON** memvalidasi dan menggabungkan (*merge* berdasarkan `id`) sinyal pribadi ke `localStorage` tanpa menyentuh backend.
4. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v61` ke `dti-shell-v66`.

## Ringkasan Pembaruan v32.18 (Status IDX, Stale Signal, Quick Copy & Deep Link, R-Multiple/Streak & Rekap Bulanan)
1. **Status Jam Bursa IDX (WIB) (`js/utils.js`, `js/app.js`, `index.html`, `css/styles.css`)**
   - Lencana status perdagangan reguler BEI di `#statusStrip` (dihitung murni dari UTC+7: Pre-Open, Sesi 1, Istirahat, Sesi 2, Pre-Close, Post-Trade, Tutup/Akhir Pekan) yang diperbarui tiap 30 detik.
   - Tooltip menyertakan detail sesi dan catatan bahwa hari libur nasional/bursa tidak terdeteksi otomatis.
2. **Penanda Sinyal Stale (`js/utils.js`, `js/app.js`, `css/styles.css`)**
   - Sinyal aktif yang belum menyentuh `Buy 1` selama `>= 14 hari` menampilkan lencana `⏳ {N}h` di pojok kanan atas kartu.
   - Jumlah sinyal stale ikut muncul pada ringkasan `Portfolio Heat` dan teks salin ringkasan posisi aktif.
3. **Quick Copy Text & Deep Link Sinyal (`js/app.js`, `css/styles.css`)**
   - Tombol ikon salin 1-klik di kanan atas setiap kartu untuk menyalin teks rencana trading terformat (lengkap dengan tanda `✓` level tersentuh, `%` target/SL, BEP, live price, status stale, dan tautan `?ticker=...`).
   - Opsi **`Copy Link`** ditambahkan ke menu popover `Copy Plan`. Membuka halaman dengan `?ticker=BBCA` (atau `?signal=`) otomatis berpindah ke tab yang sesuai, membersihkan filter penghalang, menggulir ke kartu, dan memberi sorotan animasi singkat.
4. **R-Multiple, Win/Loss Streak & Rekap Bulanan (`js/utils.js`, `js/app.js`, `css/styles.css`)**
   - `Winrate Performance` diperluas dengan **Avg R (Expectancy)**, **Streak Aktif**, dan **Rekor W / L** (berurutan kronologis; `Closed BEP` bersifat netral).
   - Panel **`Rekap Bulanan`** collapsible (status tersimpan di `localStorage` `dti_monthly_panel_open`) dengan grafik batang interaktif hingga 12 bulan terakhir (sinkron mode Sum / Compound); klik batang bulan memfilter daftar kartu langsung ke bulan tersebut.
5. **Service Worker (`sw.js`)**
   - Cache shell dinaikkan dari `dti-shell-v60` ke `dti-shell-v61`.

## Ringkasan Pembaruan v32.17 (Batas Kustom Portfolio Heat, Ekspor CSV & Salin Ringkasan)
1. **Batas Maksimum Portfolio Heat yang Dapat Diatur Sendiri (`js/utils.js`, `js/app.js`, `css/styles.css`)**
   - Disimpan secara lokal di `localStorage` **`dti_heat_limits_v1`** (default: **Waspada `6%`**, **Maks `10%`**), lengkap dengan sinkronisasi antar-tab melalui event `storage`.
   - `calculateWinrateStats(evaluatedEntries, options)` diperluas secara *backwards-compatible* menerima `warnHeatPct`, `maxHeatPct`, dan `nowMs` (opsional), serta mengembalikan `heatWarnPct`, `heatMaxPct`, `heatOverLimit`, `heatExcessPct`, `heatRemainingPct`, `heatRemainingRp`, dan `heatScaleMaxPct` dinamis (minimum `12%` agar default `6%/10%` identik dengan v32.16 dan tidak tumpang tindih saat dinaikkan).
   - Panel pengaturan inline dapat dibuka lewat tombol **`Batas`** di footer strip Portfolio Heat, dilengkapi input *Batas Waspada (%)* & *Batas Maks (%)*, preset cepat (**Konservatif `3/6%`**, **Standar `6/10%`**, **Agresif `8/15%`**), tombol **Simpan / Reset / Tutup**, pintasan keyboard (`Enter` simpan, `Esc` tutup), serta banner peringatan merah bila total heat melampaui batas maks.
2. **Ekspor CSV & Salin Ringkasan Posisi Aktif (`js/utils.js`, `js/app.js`, `css/styles.css`)**
   - Setiap entri `heatBreakdown` diperkaya dengan `symbol`, `currency`, `direction` (`LONG`/`SHORT`), `startDate`, `filledBuysCount`, `filledBuysLabels`, `entryPrice`, `effectiveAvg`, `currentPrice`, `slPrice`, `effectiveSl`, `bepPrice`, `tpPrice`, `pnlPct`, `distanceToSlPct`, `distanceToTpPct`, `distanceToEntryPct`, `buy1HitAt`, `holdingDays`, dan `riskRpAlloc`.
   - Tombol **`CSV`** memanfaatkan `downloadRowsAsCsv()` (UTF-8 BOM untuk Excel/Google Sheets) dan menghasilkan file `posisi-aktif-heat-YYYYMMDD-HHmmss.csv` (21 kolom terurut: filled berisiko → proteksi BEP → menunggu entry).
   - Tombol **`Salin`** menyusun ringkasan teks terstruktur (timestamp WIB, status Portfolio Heat, sisa kuota / selisih kelebihan, daftar posisi berisiko, proteksi BEP `0%`, dan sinyal menunggu `Buy 1`) via `navigator.clipboard.writeText` dengan fallback `fallbackCopyText()` dan notifikasi `showToast()`.
   - Penanganan klik dan keyboard dipusatkan pada listener `dom.winratePanel` yang sudah ada.
3. **Service Worker** — `CACHE_NAME` dinaikkan ke **`dti-shell-v60`**.

## Riwayat Perubahan Kumulatif (v32.6 – v32.16)
- **v32.16 (`dti-shell-v59`)** — Tombol **`Hitung Lot`** langsung ke Position Sizing (`?tab=money-management`, kirim `avg` untuk multi-buy terisi ≥2 tahap dan `bep=1`/`bepp` saat BEP aktif) + strip **Portfolio Heat** di `#winratePanel` terhubung dengan `dti_stock_calc_prefs_v2`.
- **v32.15 (`dti-shell-v58`)** — Strip metrik **Max Drawdown** (`Sum`/`Compound`), **Profit Factor**, **Avg Holding** (`buy1HitAt → hitAt`), sinkronisasi mode `Sum`/`Compound` grafik ↔ `#winratePanel`, serta badge transparansi `Hold + StatusLocked` tanpa jejak `Buy 1`.
- **v32.14 (`dti-shell-v57`)** — Revamp UI modal **Panel Admin Firebase** (state belum login & login admin, ikon header, grid metadata, pengelompokan aksi dengan ikon SVG, paritas dark/light & responsif mobile).
- **v32.13 (`dti-shell-v56`)** — Pengetatan mode **`+ Floating`** pada `#perfChartPanel` (hanya posisi yang sudah memiliki `buy1Hit === true`, termasuk `Ongoing` dan `Hold` sejak `buy1HitAt`), plus catatan tooltip jumlah sinyal menunggu entry.
- **v32.12 (`dti-shell-v55`)** — Revamp tampilan **`#winratePanel`** seragam dengan `#perfChartPanel` (dark default & light theme, bar TP/BEP/Full SL, status warna `Net Return` & `PF`).
- **v32.11 (`dti-shell-v54`)** — Revamp visual grafik kumulatif **Signal vs IHSG** (`js/perf-chart.js` & `css/styles.css`), penyesuaian ukuran SVG, warna seri, dan legenda.
- **v32.10 (`dti-shell-v53`)** — Penyelarasan token desain **Kalkulator Saham** (`kalkulator.html`, `css/calculator.css`) dengan tema global aplikasi.
- **v32.9 (`dti-shell-v52`)** — Penyempurnaan UI form input **Multi-Buy** (`Buy 2` / baris dinamis) di modal tambah/edit sinyal (`index.html`, `css/styles.css`).
- **v32.8 (`dti-shell-v51`)** — Perluasan alias kolom impor/backup (`actionUrl`, `effectiveAvg`, `targetLevel`, `hitTargetLabel`, `hitPrice`, `hitReason`) dan pembaruan alur Admin/Firestore.
- **v32.7 (`dti-shell-v50`)** — Penambahan field `PostTradeNote` & **Audit Log** (`auditLog`, maks. 25 entri) pada sinkronisasi Firestore (`js/firebase-client.js`), form modal, dan UI.
- **v32.6 (`dti-shell-v49`)** — Penyempurnaan konsistensi label/status **Closed BEP** & info proteksi BEP pada kartu dan modal (`js/app.js`).

## Fitur Terbawa dari v32.3 – v32.5
- **v32.5 (`dti-shell-v48`)** — **AutoBEP / Trailing Breakeven Multi-TP** bebas look-ahead, metadata closed Firestore (`HitReason`, `HitTargetLabel`, `TargetLevel`, `HitPrice`, `EffectiveAvg`, `HitAt`), pemisahan `BEP` vs `Full SL` di Winrate & kurva performa, banner/badge/Share Card `Closed BEP`.
- **v32.4 & v32.3** — Progress Ladder visual & `%` jarak live (`SL ── Harga ── Entry ── TP`, mendukung Short), search bar ticker (debounce 150ms, `Esc`), filter bulan WIB (`Archived`/`Stoploss`), dan 7 mode sorting cerdas.

## Cara Deploy
- Deploy isi folder **`user/`** langsung ke root hosting dashboard User.
- Deploy isi folder **`admin/`** langsung ke root hosting dashboard Admin (pastikan domain Admin sudah terdaftar di Firebase Auth → Authorized domains).
- Lakukan **hard refresh** (`Ctrl+F5`) atau buka ulang PWA setelah upload agar cache **`dti-shell-v60`** aktif.
