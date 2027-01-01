# Daily Trading Ideas — Folk Trader (v1.5.6)

Dashboard & Stock Screener Teknikal IDX untuk **User** (publik, *read-only*) dan **Admin** (manajemen sinyal, Mapping Idea, dan snapshot Screener via Cloud Firestore).

## Struktur Repo
```text
shared/       file bersama User & Admin (edit sekali, berlaku di keduanya)
  worker/     Cloudflare Worker Yahoo Finance proxy (yahoo-proxy.js)
apps/user/    file khusus User
apps/admin/   file khusus Admin (termasuk firestore.rules)
build.mjs     menyusun dist/user dan dist/admin
verify.mjs    membandingkan dist/ dengan baseline.sha256
```

## Perintah (Node 18+, tanpa npm install)
```bash
npm run build         # build dist/user & dist/admin
npm run verify        # build + cek hash terhadap baseline.sha256
npx serve dist/user   # preview lokal (atau dist/admin)
```

## Deploy

### GitHub Pages
1. **Settings → Pages → Build and deployment → Source:** pilih **GitHub Actions**.
2. Pastikan `.github/workflows/pages.yml` ada di branch `main`.
3. Output: User di `/`, Admin di `/admin/` (satu origin: `localStorage` & sesi login dipakai bersama).

### Cloudflare Pages (1 repo, 2 project)
| Project | Build command | Build output directory | Root directory |
| :--- | :--- | :--- | :--- |
| User | `node build.mjs user` | `dist/user` | *(kosong)* |
| Admin | `node build.mjs admin` | `dist/admin` | *(kosong)* |

* Pertahankan nama project/domain lama agar login, `localStorage`, dan PWA tetap sinkron.
* Publish `apps/admin/firestore.rules` melalui **Firebase Console → Firestore → Rules**.
* Deploy ulang `shared/worker/yahoo-proxy.js` ke **Cloudflare Workers** bila ada perubahan pada proxy.

## Aturan Edit
* Jangan edit `dist/` secara langsung (selalu ditimpa saat `build`).
* Satu path hanya boleh ada di `shared/` **atau** `apps/<target>/`.
* Saat rilis versi baru, naikkan `CACHE_NAME` di `shared/sw.js` dan `APP_VERSION` di kedua `config.js`.

Catatan rilis & panduan deploy: [README-DEPLOY.md](README-DEPLOY.md)
