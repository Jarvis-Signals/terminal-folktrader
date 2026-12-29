import { registerIdxHolidaysYear } from './utils.js';

const CACHE_KEY = 'dti_idx_holidays_cache_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function normalizePayload(year, raw) {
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

function readCache() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(cacheObj) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cacheObj));
  } catch {
    // Abaikan bila quota localStorage penuh
  }
}

/**
 * Memuat cache hari libur dari localStorage secara sinkron saat boot
 * agar badge status bursa tidak berkedip sebelum fetch selesai.
 */
export function hydrateIdxHolidaysFromStorage() {
  const cache = readCache();
  let count = 0;
  for (const [yr, entry] of Object.entries(cache)) {
    if (entry?.data?.holidays) {
      registerIdxHolidaysYear(Number(yr), entry.data.holidays, entry.source || 'cache');
      count += 1;
    }
  }
  return count;
}

/**
 * Memuat JSON libur tahunan (default: tahun WIB berjalan & tahun berikutnya).
 * Skema hybrid: coba remoteUrlTemplate (opsional) dengan cache 24 jam,
 * lalu fallback ke snapshot lokal ./data/holidays/{year}.json (offline-safe).
 */
export async function ensureIdxHolidaysLoaded({
  years = [],
  remoteUrlTemplate = '',
  onUpdate
} = {}) {
  const wibYear = new Date(Date.now() + 7 * 3600 * 1000).getUTCFullYear();
  const targetYears = years.length ? years : [wibYear, wibYear + 1];
  const cache = readCache();
  const now = Date.now();
  let updated = false;

  await Promise.all(
    targetYears.map(async (yr) => {
      const key = String(yr);
      const cached = cache[key];
      if (cached?.data?.holidays && now - Number(cached.fetchedAt || 0) < CACHE_TTL_MS) {
        registerIdxHolidaysYear(yr, cached.data.holidays, cached.source || 'cache');
        return;
      }

      const sources = [];
      if (remoteUrlTemplate) {
        sources.push({
          url: remoteUrlTemplate.replace('{year}', key),
          source: 'tanggalmerah.upset.dev'
        });
      }
      sources.push({
        url: `./data/holidays/${key}.json`,
        source: 'snapshot-lokal'
      });

      for (const s of sources) {
        try {
          const res = await fetch(s.url, { cache: 'no-cache' });
          if (!res.ok) continue;
          const raw = await res.json();
          const normalized = normalizePayload(yr, raw);
          registerIdxHolidaysYear(yr, normalized.holidays, s.source);
          cache[key] = { fetchedAt: now, source: s.source, data: normalized };
          updated = true;
          return;
        } catch {
          // Lanjut ke sumber berikutnya (snapshot lokal)
        }
      }
    })
  );

  if (updated) {
    writeCache(cache);
    if (typeof onUpdate === 'function') onUpdate();
  }
}
