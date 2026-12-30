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

const CACHE_KEY = 'dti_idx_holidays_cache_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function normalizeHolidayPayload(year, raw) {
  const list = Array.isArray(raw?.holidays) ? raw.holidays : [];
  return {
    year: Number(raw?.year || year),
    holidays: list
      .filter((h) => h && /^\d{4}-\d{2}-\d{2}$/.test(String(h.date || '')))
      .map((h) => ({
        date: String(h.date).trim(),
        day: String(h.day || '').trim(),
        name: String(h.name || 'Hari Libur Nasional').trim(),
        type: h.type === 'leave' ? 'leave' : 'holiday'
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

      const sources = [];
      if (remoteUrlTemplate && typeof remoteUrlTemplate === 'string') {
        const remoteUrl = remoteUrlTemplate.trim().replace(/\{year\}/g, key);
        if (/^https?:\/\//i.test(remoteUrl)) {
          let remoteSource = 'remote';
          try {
            remoteSource = new URL(remoteUrl).hostname || 'remote';
          } catch {
            // Fallback label 'remote' bila URL tidak dapat diparsing
          }
          sources.push({ url: remoteUrl, source: remoteSource });
        }
      }
      sources.push({ url: `./data/holidays/${key}.json`, source: 'snapshot-lokal' });

      for (const src of sources) {
        try {
          const res = await fetch(src.url, { cache: 'no-cache' });
          if (!res || !res.ok) continue;
          const raw = await res.json();
          const normalized = normalizeHolidayPayload(yr, raw);
          if (normalized.holidays.length === 0) continue;
          registerIdxHolidaysYear(yr, normalized.holidays, src.source);
          cache[key] = { fetchedAt: now, source: src.source, data: normalized };
          updated = true;
          return;
        } catch {
          // Lanjut ke sumber berikutnya (snapshot lokal)
        }
      }
    })
  );

  if (updated) {
    writeHolidayCache(cache);
    if (typeof onUpdate === 'function') onUpdate();
  }
}
