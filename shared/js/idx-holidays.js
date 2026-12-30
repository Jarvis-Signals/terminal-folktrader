/**
 * Loader hybrid kalender libur nasional & cuti bersama Indonesia (BEI / IDX).
 * Strategi:
 * 1. Hydrate instan dari localStorage agar badge status bursa tidak berkedip.
 * 2. Ambil JSON tahunan (tahun berjalan & tahun berikutnya):
 *    - Opsional endpoint remote (mis. CONFIG.IDX_HOLIDAYS_API_URL) dengan TTL 24 jam.
 *    - Fallback otomatis ke snapshot lokal ./data/holidays/{year}.json (offline-safe & bebas CORS).
 * 3. Daftarkan hasilnya ke registry in-memory di utils.js.
 */
import { registerIdxHolidaysYear } from './utils.js';

const CACHE_KEY = 'dti_idx_holidays_cache_v3';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 6000;
// Respons API dianggap lengkap bila memuat minimal sekian tanggal setahun
const MIN_COMPLETE_ENTRIES = 15;

function normalizeHolidayPayload(year, raw) {
  // Snapshot lokal: { year, holidays }. API tanggalmerah: { success, data, meta }.
  const list = [raw?.holidays, raw?.data].find(Array.isArray) || [];
  return {
    year: Number(year),
    holidays: list
      .filter((h) => h && /^\d{4}-\d{2}-\d{2}$/.test(String(h.date || '')) && String(h.date).startsWith(`${year}-`))
      .map((h) => ({
        date: String(h.date).trim(),
        day: String(h.day || '').trim(),
        name: String(h.name || 'Hari Libur Nasional').trim(),
        type: h.type === 'leave' || h.type === 'exchange' ? h.type : 'holiday'
      }))
  };
}

function readHolidayCache() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeHolidayCache(cacheObj) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cacheObj));
  } catch {
    // Abaikan bila storage penuh / dibatasi browser
  }
}

export function hydrateIdxHolidaysFromStorage() {
  const cache = readHolidayCache();
  let loaded = 0;
  for (const [yr, entry] of Object.entries(cache)) {
    const yearNum = Number(yr);
    if (!Number.isInteger(yearNum) || !Array.isArray(entry?.data?.holidays) || entry.data.holidays.length === 0) continue;
    registerIdxHolidaysYear(yearNum, entry.data.holidays, entry.source || 'cache');
    loaded += 1;
  }
  return loaded;
}

async function fetchHolidayList(year, url) {
  try {
    const res = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout?.(FETCH_TIMEOUT_MS) });
    if (!res || !res.ok) return [];
    return normalizeHolidayPayload(year, await res.json()).holidays;
  } catch {
    return [];
  }
}

export async function ensureIdxHolidaysLoaded({
  years = [],
  remoteUrlTemplate = '',
  onUpdate
} = {}) {
  const wibYear = new Date(Date.now() + 7 * 3600 * 1000).getUTCFullYear();
  const targetYears = Array.isArray(years) && years.length ? years : [wibYear, wibYear + 1];
  const cache = readHolidayCache();
  const now = Date.now();
  let updated = false;

  await Promise.all(
    targetYears.map(async (yrRaw) => {
      const yr = Number(yrRaw);
      if (!Number.isInteger(yr)) return;
      const key = String(yr);
      const cached = cache[key];
      const isFresh =
        Array.isArray(cached?.data?.holidays) &&
        cached.data.holidays.length > 0 &&
        now - Number(cached.fetchedAt || 0) < CACHE_TTL_MS;
      if (isFresh) {
        registerIdxHolidaysYear(yr, cached.data.holidays, cached.source || 'cache');
        return;
      }

      const remoteUrl = String(remoteUrlTemplate || '').trim().replace(/\{year\}/g, key);
      const useRemote = /^https?:\/\//i.test(remoteUrl);
      const [local, remote] = await Promise.all([
        fetchHolidayList(yr, `./data/holidays/${key}.json`),
        useRemote ? fetchHolidayList(yr, remoteUrl) : []
      ]);

      // API lengkap = acuan (libur yang dibatalkan ikut hilang); hanya libur khusus bursa (type 'exchange') dari lokal yang dipertahankan.
      // API tidak lengkap / gagal = digabung dengan lokal.
      const base = remote.length >= MIN_COMPLETE_ENTRIES ? local.filter((h) => h.type === 'exchange') : local;
      const merged = [...new Map([...base, ...remote].map((h) => [h.date, h])).values()];
      if (merged.length === 0) return;

      const source = remote.length ? new URL(remoteUrl).hostname : 'snapshot-lokal';
      registerIdxHolidaysYear(yr, merged, source);
      // API gagal: fetchedAt 0 supaya dicoba lagi pada pemuatan berikutnya
      cache[key] = { fetchedAt: useRemote && !remote.length ? 0 : now, source, data: { year: yr, holidays: merged } };
      updated = true;
    })
  );

  if (updated) {
    writeHolidayCache(cache);
    if (typeof onUpdate === 'function') onUpdate();
  }
}
