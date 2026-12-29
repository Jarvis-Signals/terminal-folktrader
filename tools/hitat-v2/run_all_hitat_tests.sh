#!/usr/bin/env bash
set -euo pipefail

BASE_ZIP="${1:-${ZIP_PATH:-terminal-folktrader-v1.5.6-hitat-v2-github-ready.zip}}"
OUT_ZIP="${2:-}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: python3 tidak ditemukan di PATH." >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node tidak ditemukan di PATH." >&2
  exit 1
fi
if [[ ! -f "$BASE_ZIP" ]]; then
  echo "ERROR: arsip sumber tidak ditemukan: $BASE_ZIP" >&2
  echo "Pemakaian: ./run_all_hitat_tests.sh [path-zip-sumber] [path-zip-output-opsional]" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d -t folktrader_hitat_XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT
TMP_ZIP="$TMP_DIR/patched.zip"

echo "==> [1/3] Dry-run patch & cek sintaks"
python3 patch_hitat_v2.py --zip "$BASE_ZIP" --dry-run --check-syntax

echo ""
echo "==> [2/3] Terapkan patch ke arsip sementara"
python3 patch_hitat_v2.py --zip "$BASE_ZIP" --out "$TMP_ZIP" --check-syntax

echo ""
echo "==> [3/3] Jalankan seluruh 3 suite pengujian Node.js"
ZIP_PATH="$TMP_ZIP" node --test test_hitat_v2.mjs test_hitat_fetch_v2.mjs test_hitat_firebase_v2.mjs

if [[ -n "$OUT_ZIP" ]]; then
  mkdir -p "$(dirname "$OUT_ZIP")"
  cp "$TMP_ZIP" "$OUT_ZIP"
  echo ""
  echo "Arsip hasil patch terverifikasi disimpan ke: $OUT_ZIP"
fi
