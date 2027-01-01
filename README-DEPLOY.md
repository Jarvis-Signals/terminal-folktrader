# Panduan Deploy & Ringkasan Rilis — v1.2.0

Dokumen ini merangkum perubahan utama hingga **v1.2.0** dan langkah deploy untuk build **`user/`** serta **`admin/`**.

## Ringkasan v1.2.0 (Deteksi Libur BEI Hybrid JSON Tahunan)
* **Deteksi Otomatis Hari Libur BEI (`shared/js/idx-holidays.js` & `shared/data/holidays/2023–2027.json`):** Menggunakan pendekatan *hybrid* JSON tahunan (hydrate sinkron dari `localStorage`, TTL cache 24 jam, dukungan opsional `CONFIG.IDX_HOLIDAYS_API_URL`, serta fallback otomatis ke snapshot lokal offline-safe bebas CORS).
* **Status & Countdown Akurat (`shared/js/utils.js`):** `getIdxMarketStatus()` menampilkan status **`IDX Libur`** saat hari libur nasional/cuti bersama, dan `getIdxSessionScheduleInfo()` menghitung mundur ke hari bursa berikutnya melewati akhir pekan & libur beruntun (termasuk `2027-01-01`).
* **Penyelarasan Versi `1.2.0`:** Menyelaraskan teks versi fallback di `package.json`, seluruh HTML `user`/`admin`, `screener.js`, `disclaimer.js`, `tour.js`, `sw.js` (`dti-shell-v1.2.0-r5`), serta dokumentasi.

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
