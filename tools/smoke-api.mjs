// Cek API libur asli: node tools/smoke-api.mjs
const year = new Date(Date.now() + 7 * 3600 * 1000).getUTCFullYear();
let failed = false;
for (const y of [year, year + 1]) {
  try {
    const res = await fetch(`https://tanggalmerah.upset.dev/api/holidays?year=${y}`, { signal: AbortSignal.timeout(10000) });
    const list = (await res.json())?.data ?? [];
    const ok = res.ok && list.length >= 15 && list.every((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date) && h.type);
    console.log(`${ok ? 'OK   ' : 'CEK  '} ${y}: HTTP ${res.status}, ${list.length} tanggal, CORS=${res.headers.get('access-control-allow-origin')}`);
    failed ||= !ok;
  } catch (err) {
    console.log(`GAGAL ${y}: ${err.message}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
