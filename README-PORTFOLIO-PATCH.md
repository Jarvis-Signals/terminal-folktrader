# Patch Portfolio Tracker — terminal-folktrader (v4, Full Navigation + UI Parity)

Ekstrak seluruh isi ZIP ini langsung ke folder root repo `terminal-folktrader`.

## Daftar File
- `shared/css/portfolio.css` (selaras dengan design token `styles.css` dark & light mode)
- `shared/js/portfolio-modals.js` (modal + Add Position / Buy / Sell & Share Card Canvas 4 tema)
- `shared/js/portfolio-view.js` (engine tab, tabel, sorting, Lot/Shares, localStorage / hook Firestore & Yahoo Proxy)
- `apps/user/portfolio.html` (halaman Portfolio Tracker lengkap dengan header & theme switcher asli)
- `apps/user/index.html` (sudah ditambah link `<a href="./portfolio.html">Portfolio</a>` di header)
- `apps/user/screener.html` (sudah ditambah link `<a href="./portfolio.html">Portfolio</a>` di header)
- `apps/user/mappingidea.html` (sudah ditambah link `<a href="./portfolio.html">Portfolio</a>` di header)
- `apps/user/kalkulator.html` (sudah ditambah link `<a href="./portfolio.html">Portfolio</a>` di header)
- `apps/admin/firestore.rules` (file utuh sudah termasuk blok `match /users/{uid}` untuk `portfolio` & `portfolio_tx`)

## Deploy
1. Deploy Firestore rules:
   ```bash
   firebase deploy --only firestore:rules
   ```
2. Verifikasi build & push ke GitHub:
   ```bash
   node build.mjs
   node verify.mjs
   git add shared/css/portfolio.css shared/js/portfolio-modals.js shared/js/portfolio-view.js apps/user/portfolio.html apps/user/index.html apps/user/screener.html apps/user/mappingidea.html apps/user/kalkulator.html apps/admin/firestore.rules
   git commit -m "feat: add portfolio tracker with full nav links, UI parity, and firestore rules"
   git push origin main
   ```
