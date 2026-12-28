# Daily Trading Ideas — Folk Trader (monorepo)

## Struktur
    shared/       file yang identik untuk User & Admin (edit sekali, berlaku di keduanya)
    apps/user/    file khusus User
    apps/admin/   file khusus Admin (termasuk firestore.rules)
    build.mjs     menyusun dist/user dan dist/admin
    verify.mjs    membandingkan dist/ dengan project asli

## Perintah (Node 18+, tanpa npm install)
    npm run verify        # build + cek identik
    npm run build         # build keduanya
    npx serve dist/user   # coba lokal (atau dist/admin)

## Deploy GitHub Pages
1. Settings → Pages → Build and deployment → Source: **GitHub Actions**.
2. Pastikan `.github/workflows/pages.yml` ada di branch `main`.
3. Hasil: User di `/`, Admin di `/admin/`.

User & Admin satu origin di GitHub Pages: data browser (localStorage) dan sesi login dipakai bersama.

## Deploy (1 repo GitHub, 2 project Cloudflare Pages)
| Project | Build command          | Build output directory | Root directory |
|---------|------------------------|------------------------|----------------|
| User    | `node build.mjs user`  | `dist/user`            | (kosong)       |
| Admin   | `node build.mjs admin` | `dist/admin`           | (kosong)       |

Kalau memakai Workers Static Assets: arahkan assets directory ke `dist/user` / `dist/admin`.

- Pertahankan nama project / domain lama agar login, data localStorage, dan PWA yang terpasang tidak hilang.
- `firestore.rules` tetap di-publish lewat Firebase Console (`apps/admin/firestore.rules`).
- Worker proxy: `shared/worker/yahoo-proxy.js` (tidak berubah, tidak perlu deploy ulang).

## Aturan edit
- Jangan edit `dist/` (selalu ditimpa saat build).
- Satu path hanya boleh ada di `shared/` ATAU `apps/<target>/`.
- Kalau file shared perlu berbeda: pindahkan ke kedua folder `apps/`.
- Saat rilis, naikkan `CACHE_NAME` di `shared/sw.js` dan `APP_VERSION` di kedua `config.js`.

Riwayat versi: [README-DEPLOY.md](README-DEPLOY.md)
