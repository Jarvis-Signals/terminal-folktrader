# Folktrader HitAt v2 — Patch & Unit Test Toolkit

Paket ini berisi seluruh skrip patch 2-tahap akurasi `HitAt` (`1m -> 5m -> 15m -> 1d` + `HitAtSource`) beserta 3 suite pengujian unit Node.js *zero-dependency* untuk arsip `terminal-folktrader-v1.5.6-chart-patched-v2.zip`.

> **Catatan:** Arsip kode sumber aplikasi `terminal-folktrader-v1.5.6-chart-patched-v2.zip` tidak disertakan di paket ini. Letakkan file tersebut di folder yang sama (atau berikan path-nya melalui argumen/`ZIP_PATH`).

## Isi Paket

| File | Fungsi |
| :--- | :--- |
| `patch_hitat_v2.py` | Skrip Python patch 2-tahap `HitAt` & `HitAtSource` dengan `--dry-run`, *unified diff*, idempotensi, dan `--check-syntax`. |
| `test_hitat_v2.mjs` | Suite tes unit untuk `HIT_AT_SOURCE_RANK`, `isHitAtUpgrade`, `getHitDayWindowSec`, `resolveExactHitAt`, dan clamping `startSec`/`reopenSec`. |
| `test_hitat_fetch_v2.mjs` | Suite tes mock `fetch` untuk `fetchRefinedHitAt` (`1m -> 5m -> 15m`, `pendingCandle`, `exhausted`, error jaringan) dan guard/cooldown `shouldTryRefineHitAt`. |
| `test_hitat_firebase_v2.mjs` | Suite tes untuk `canRefineHitAt`, paritas `HIT_AT_RANK`, `formatHitAtWib`, `alreadyClosedSame`/`isRefiningHitAt`, `patchData` merge parsial, dan `auditLog` `refine_hit_at`. |
| `run_all_hitat_tests.sh` | Runner satu perintah: dry-run -> apply ke zip sementara -> `node --check` -> seluruh 3 suite tes -> simpan output zip opsional. |
| `package.json` | Shortcut skrip `npm run ...` (tanpa dependensi eksternal). |
| `.gitignore` | Mencegah `*.zip`, `*.diff`, `*.tmp`, `.env`, dan cache ter-commit ke GitHub. |
| `.github/workflows/hitat-tests.yml` | Workflow GitHub Actions untuk validasi sintaks & eksekusi tes otomatis bila arsip sumber tersedia. |

## Menjalankan Patch & Pengujian

Prasyarat: **Python 3.10+** dan **Node.js 18.18+** (disarankan Node.js 20+).

### 1. Ekstrak paket
```bash
unzip folktrader-hitat-v2-github.zip -d folktrader-hitat-v2
cd folktrader-hitat-v2
```

### 2. Jalankan sekaligus (dry-run + patch + 3 suite tes)
```bash
./run_all_hitat_tests.sh /path/ke/terminal-folktrader-v1.5.6-chart-patched-v2.zip terminal-folktrader-v1.5.6-hitat-v2.zip
```

### 3. Atau jalankan per langkah
```bash
# Inspeksi diff tanpa menulis file
python3 patch_hitat_v2.py --zip terminal-folktrader-v1.5.6-chart-patched-v2.zip --dry-run --check-syntax

# Terapkan patch
python3 patch_hitat_v2.py --zip terminal-folktrader-v1.5.6-chart-patched-v2.zip --out terminal-folktrader-v1.5.6-hitat-v2.zip --check-syntax

# Jalankan seluruh 3 suite tes
ZIP_PATH=terminal-folktrader-v1.5.6-hitat-v2.zip node --test test_hitat_v2.mjs test_hitat_fetch_v2.mjs test_hitat_firebase_v2.mjs
```

## Push ke GitHub

### Opsi A — Push toolkit patch & tes ini saja
```bash
git init
git branch -M main
git add .
git commit -m "feat: add HitAt v2 2-stage patch script and unit test suite"
git remote add origin https://github.com/<USERNAME>/<REPO>.git
git push -u origin main
```

### Opsi B — Push kode aplikasi hasil patch ke repo GitHub
1. Buat zip hasil patch yang sudah lolos seluruh tes (langkah 2 di atas).
2. Ekstrak ke folder repo lokal yang bersih:
   ```bash
   mkdir terminal-folktrader-repo && cd terminal-folktrader-repo
   unzip ../terminal-folktrader-v1.5.6-hitat-v2.zip
   ```
3. Salin `.gitignore` (dan opsional `patch_hitat_v2.py`, `test_hitat_*.mjs`, `run_all_hitat_tests.sh`, `.github/`).
4. **Periksa kredensial/konfigurasi sensitif** (seperti `config.js` atau `.env`) sebelum repo dibuat publik.
5. Inisialisasi dan push:
   ```bash
   git init
   git branch -M main
   git add .
   git commit -m "feat: apply 2-stage HitAt accuracy patch and HitAtSource"
   git remote add origin https://github.com/<USERNAME>/<REPO>.git
   git push -u origin main
   ```
