# Patch Portfolio Tracker — terminal-folktrader (v2)

Ekstrak seluruh isi ZIP ini langsung ke folder root repo `terminal-folktrader` (tanpa menghapus/menimpa logic yang sudah ada).

## Daftar File
- `shared/css/portfolio.css`
- `shared/js/portfolio-modals.js`
- `shared/js/portfolio-view.js`
- `apps/user/portfolio.html`
- `apps/admin/firestore-portfolio.rules.snippet` (snippet rules untuk ditambahkan ke `apps/admin/firestore.rules`)

## Langkah Setelah Ekstrak
1. Tambahkan tautan navigasi `<a href="./portfolio.html">Portfolio</a>` di menu halaman `apps/user/index.html`, `screener.html`, `mappingidea.html`, dan `kalkulator.html`.
2. (Opsional untuk sync Firestore) Salin isi `apps/admin/firestore-portfolio.rules.snippet` ke dalam blok `match /users/{uid}` di `apps/admin/firestore.rules`, lalu jalankan:
   ```bash
   firebase deploy --only firestore:rules
   ```
3. Jalankan verifikasi build repo:
   ```bash
   node build.mjs
   node verify.mjs
   ```
4. Push ke GitHub:
   ```bash
   git add shared/css/portfolio.css shared/js/portfolio-modals.js shared/js/portfolio-view.js apps/user/portfolio.html apps/user/index.html apps/admin/firestore.rules
   git commit -m "feat: add modular portfolio tracker, share card, and firestore rules"
   git push origin main
   ```
