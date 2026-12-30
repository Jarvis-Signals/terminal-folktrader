#!/usr/bin/env node
/**
 * test_hitat_v2.mjs
 * Pengujian unit zero-dependency untuk patch 2-tahap HitAt langsung dari zip hasil patch.
 *
 * Cara menjalankan:
 *   node --test test_hitat_v2.mjs
 *   ZIP_PATH=terminal-folktrader-v1.5.6-hitat-v2.zip node --test test_hitat_v2.mjs
 *   node test_hitat_v2.mjs terminal-folktrader-v1.5.6-hitat-v2.zip
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const DEFAULT_ZIP_CANDIDATES = [
  'terminal-folktrader-v1.5.6-hitat-v2.zip',
  'terminal-folktrader-v1.5.6-chart-patched-v2-hitat-v2.zip',
  'terminal-folktrader-v1.5.6-patched-v2-hitat-v2.zip',
  'terminal-folktrader-v1.5.6-chart-patched-v2.zip'
];

const WIB_OFFSET = 7 * 3600;
const EST_OFFSET = -5 * 3600;
const ms = (iso) => Date.parse(iso);
const sec = (iso) => Math.floor(Date.parse(iso) / 1000);

// ==============================================================================
// Pure-JS ZIP reader (mendukung STORE & DEFLATE, tanpa dependensi eksternal)
// ==============================================================================

function resolveZipPath() {
  if (process.env.ZIP_PATH) {
    const p = path.resolve(process.env.ZIP_PATH);
    if (!fs.existsSync(p)) {
      throw new Error(`ZIP_PATH tidak ditemukan: ${p}`);
    }
    return p;
  }

  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--zip' && args[i + 1]) {
      const p = path.resolve(args[i + 1]);
      if (!fs.existsSync(p)) throw new Error(`File zip tidak ditemukan: ${p}`);
      return p;
    }
    if (args[i].startsWith('--zip=')) {
      const p = path.resolve(args[i].slice('--zip='.length));
      if (!fs.existsSync(p)) throw new Error(`File zip tidak ditemukan: ${p}`);
      return p;
    }
    if (!args[i].startsWith('-') && args[i].toLowerCase().endsWith('.zip')) {
      const p = path.resolve(args[i]);
      if (!fs.existsSync(p)) throw new Error(`File zip tidak ditemukan: ${p}`);
      return p;
    }
  }

  for (const cand of DEFAULT_ZIP_CANDIDATES) {
    const p = path.resolve(cand);
    if (fs.existsSync(p)) return p;
  }

  throw new Error(
    `Arsip zip tidak ditemukan (${DEFAULT_ZIP_CANDIDATES.join(', ')}). ` +
    'Set ZIP_PATH=<path> atau oper path .zip sebagai argumen.'
  );
}

function readZipEntries(zipFilePath) {
  const buf = fs.readFileSync(zipFilePath);
  if (buf.length < 22) {
    throw new Error(`File zip terlalu kecil / rusak: ${zipFilePath}`);
  }

  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`Header EOCD ZIP tidak ditemukan di ${zipFilePath}`);
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  const entries = new Map();
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error(`Central Directory ZIP rusak pada entry #${i}`);
    }

    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');

    pos += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;

    entries.set(name, { method, compSize, uncompSize, localHeaderOffset });
  }

  return {
    names: [...entries.keys()],
    read(name) {
      const meta = entries.get(name);
      if (!meta) throw new Error(`Entry tidak ditemukan: ${name}`);

      const lh = meta.localHeaderOffset;
      if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
        throw new Error(`Local file header rusak untuk ${name}`);
      }

      const lhNameLen = buf.readUInt16LE(lh + 26);
      const lhExtraLen = buf.readUInt16LE(lh + 28);
      const dataStart = lh + 30 + lhNameLen + lhExtraLen;
      const dataEnd = dataStart + meta.compSize;
      if (dataEnd > buf.length) {
        throw new Error(`Data terpotong untuk ${name}`);
      }

      const compData = buf.subarray(dataStart, dataEnd);
      let out;
      if (meta.method === 0) {
        out = Buffer.from(compData);
      } else if (meta.method === 8) {
        out = zlib.inflateRawSync(compData);
      } else {
        throw new Error(`Metode kompresi ZIP tidak didukung (${meta.method}) pada ${name}`);
      }

      if (out.length !== meta.uncompSize) {
        throw new Error(`Ukuran hasil ekstrak tidak cocok untuk ${name}`);
      }
      return out;
    }
  };
}

function loadUtilsFromZip(zipFilePath) {
  const zip = readZipEntries(zipFilePath);
  const utilsEntry = zip.names.find((n) => n.endsWith('shared/js/utils.js'));
  if (!utilsEntry) {
    throw new Error(`Tidak menemukan shared/js/utils.js di dalam ${zipFilePath}`);
  }
  const prefix = utilsEntry.slice(0, -'shared/js/utils.js'.length);
  const sharedDirPrefix = `${prefix}shared/js/`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'folktrader-hitat-test-'));
  fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ type: 'module' }));

  for (const name of zip.names) {
    if (name.startsWith(sharedDirPrefix) && name.endsWith('.js')) {
      const rel = name.slice(prefix.length);
      const dest = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, zip.read(name));
    }
  }

  return {
    tmpDir,
    utilsFile: path.join(tmpDir, 'shared/js/utils.js'),
    utilsEntry
  };
}

// ==============================================================================
// Bootstrap modul dari zip
// ==============================================================================

const zipPath = resolveZipPath();
const { tmpDir, utilsFile, utilsEntry } = loadUtilsFromZip(zipPath);

let utils;
try {
  utils = await import(pathToFileURL(utilsFile).href);
} catch (err) {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  throw err;
}

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

for (const requiredExport of [
  'HIT_AT_SOURCE_RANK',
  'normalizeHitAtSource',
  'getHitAtSourceRank',
  'resolveCandleHitAtSource',
  'isHitAtUpgrade',
  'getHitDayWindowSec',
  'resolveExactHitAt',
  'evaluateTargetStatus',
  'getIdxTickSize',
  'normalizeStartDateKey'
]) {
  if (!(requiredExport in utils)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(
      `Export '${requiredExport}' tidak ditemukan di ${utilsEntry} (${zipPath}). ` +
      'Pastikan arsip ini adalah hasil patch patch_hitat_v2.py.'
    );
  }
}

const {
  HIT_AT_SOURCE_RANK,
  normalizeHitAtSource,
  getHitAtSourceRank,
  resolveCandleHitAtSource,
  isHitAtUpgrade,
  getHitDayWindowSec,
  resolveExactHitAt,
  evaluateTargetStatus,
  getIdxTickSize,
  normalizeStartDateKey
} = utils;

console.log(`Menguji arsip: ${zipPath} (${utilsEntry})`);

const baseItem = (overrides = {}) => ({
  Ticker: 'ADRO',
  YahooSymbol: 'ADRO.JK',
  Entry: '2300',
  TP: '2400',
  SL: '2200',
  StartDate: '2026-12-22',
  Status: 'Active',
  Tab: 'Active',
  ...overrides
});

const baseQuote = (overrides = {}) => ({
  symbol: 'ADRO.JK',
  currency: 'IDR',
  price: 2310,
  dayHigh: 2320,
  dayLow: 2290,
  gmtoffset: WIB_OFFSET,
  marketTime: ms('2026-12-22T09:00:00Z'), // 16:00 WIB
  marketTimeVerified: true,
  rawCandles: [],
  rawCandlesInterval: '1d',
  rawCandlesIsIntraday: false,
  ...overrides
});

// ==============================================================================
// 1. Metadata sumber HitAtSource
// ==============================================================================

describe('HitAtSource helpers', () => {
  it('menormalisasi label sumber dan rank dengan benar', () => {
    assert.equal(normalizeHitAtSource('  CANDLE_5M '), 'candle_5m');
    assert.equal(normalizeHitAtSource(''), 'unknown');
    assert.equal(normalizeHitAtSource('sumber_asing'), 'unknown');
    assert.equal(getHitAtSourceRank('manual'), HIT_AT_SOURCE_RANK.manual);
    assert.equal(getHitAtSourceRank('candle_1m'), 8);
    assert.equal(getHitAtSourceRank('candle_5m'), 6);
    assert.equal(getHitAtSourceRank('candle_15m'), 5);
    assert.equal(getHitAtSourceRank('quote'), 2);
    assert.equal(getHitAtSourceRank('candle_1d'), 1);
    assert.equal(getHitAtSourceRank('tidak_dikenal'), 0);
  });

  it('memetakan interval candle ke HitAtSource dan memprioritaskan flag isDaily', () => {
    assert.equal(resolveCandleHitAtSource('1m', false), 'candle_1m');
    assert.equal(resolveCandleHitAtSource('5m', false), 'candle_5m');
    assert.equal(resolveCandleHitAtSource('15m', false), 'candle_15m');
    assert.equal(resolveCandleHitAtSource('60m', false), 'candle_1h');
    assert.equal(resolveCandleHitAtSource('1d', false), 'candle_1d');
    assert.equal(resolveCandleHitAtSource('15m', true), 'candle_1d');
    assert.equal(resolveCandleHitAtSource('custom', false), 'quote');
  });
});

// ==============================================================================
// 2. isHitAtUpgrade
// ==============================================================================

describe('isHitAtUpgrade', () => {
  const t1 = ms('2026-12-29T02:30:00Z');
  const t2 = ms('2026-12-29T02:32:00Z');

  it('menolak nextHitAt yang tidak valid', () => {
    assert.equal(isHitAtUpgrade('legacy', 'candle_1m', t1, null), false);
    assert.equal(isHitAtUpgrade('legacy', 'candle_1m', t1, 0), false);
    assert.equal(isHitAtUpgrade('legacy', 'candle_1m', t1, -100), false);
    assert.equal(isHitAtUpgrade('legacy', 'candle_1m', t1, NaN), false);
  });

  it('tidak pernah menimpa sumber manual, namun mengizinkan manual menimpa sumber lain', () => {
    assert.equal(isHitAtUpgrade('manual', 'candle_1m', t1, t2), false);
    assert.equal(isHitAtUpgrade('manual', 'manual', t1, t2), false);
    assert.equal(isHitAtUpgrade('manual', 'quote', null, t2), false);
    assert.equal(isHitAtUpgrade('candle_1m', 'manual', t1, t2), true);
    assert.equal(isHitAtUpgrade('candle_1d', 'manual', t1, t2), true);
  });

  it('mengizinkan pengisian awal bila prevHitAt kosong (kecuali manual)', () => {
    assert.equal(isHitAtUpgrade('unknown', 'candle_1d', null, t1), true);
    assert.equal(isHitAtUpgrade('candle_1m', 'candle_1d', 0, t1), true);
    assert.equal(isHitAtUpgrade('legacy', 'quote', NaN, t1), true);
  });

  it('mencegah quote menimpa candle_* (termasuk candle_1d historis)', () => {
    assert.equal(isHitAtUpgrade('candle_1d', 'quote', t1, t2), false);
    assert.equal(isHitAtUpgrade('candle_15m', 'quote', t1, t2), false);
    assert.equal(isHitAtUpgrade('candle_1m', 'quote', t1, t2), false);
    assert.equal(isHitAtUpgrade('legacy', 'quote', t1, t2), true);
  });

  it('mengikuti urutan naik legacy -> candle_1d -> candle_15m -> candle_5m -> candle_1m', () => {
    assert.equal(isHitAtUpgrade('legacy', 'candle_1d', t1, t2), true);
    assert.equal(isHitAtUpgrade('candle_1d', 'candle_15m', t1, t2), true);
    assert.equal(isHitAtUpgrade('candle_15m', 'candle_5m', t1, t2), true);
    assert.equal(isHitAtUpgrade('candle_5m', 'candle_1m', t1, t2), true);
    assert.equal(isHitAtUpgrade('quote', 'candle_15m', t1, t2), true);
    assert.equal(isHitAtUpgrade('quote', 'candle_1m', t1, t2), true);
  });

  it('menolak rank sama maupun downgrade', () => {
    assert.equal(isHitAtUpgrade('candle_1m', 'candle_1m', t1, t2), false);
    assert.equal(isHitAtUpgrade('candle_5m', 'candle_5m', t1, t2), false);
    assert.equal(isHitAtUpgrade('candle_1m', 'candle_5m', t1, t2), false);
    assert.equal(isHitAtUpgrade('candle_5m', 'candle_15m', t1, t2), false);
    assert.equal(isHitAtUpgrade('candle_15m', 'candle_1d', t1, t2), false);
  });
});

// ==============================================================================
// 3. getHitDayWindowSec
// ==============================================================================

describe('getHitDayWindowSec', () => {
  it('menghitung tengah malam WIB & batas akhir hari lampau dengan benar', () => {
    const anchor = sec('2026-12-22T02:30:00Z');
    const now = sec('2026-12-29T07:00:00Z');

    const win = getHitDayWindowSec(anchor, {
      offsetSec: WIB_OFFSET,
      effectiveStartSec: 0,
      nowSec: now
    });

    assert.equal(win.ymd, '2026-12-22');
    assert.equal(win.period1, sec('2026-12-21T17:00:00Z'));
    assert.equal(win.period2, sec('2026-12-22T17:05:00Z'));
  });

  it('memotong period1 ke effectiveStartSec - 300 bila jatuh di hari yang sama', () => {
    const anchor = sec('2026-12-22T04:00:00Z');
    const startSameDay = sec('2026-12-22T02:00:00Z');
    const now = sec('2026-12-29T07:00:00Z');

    const win = getHitDayWindowSec(anchor, {
      offsetSec: WIB_OFFSET,
      effectiveStartSec: startSameDay,
      nowSec: now
    });

    assert.equal(win.period1, sec('2026-12-22T01:55:00Z'));
  });

  it('tetap menahan period1 di tengah malam bila effectiveStartSec ada di hari sebelumnya atau tepat awal hari', () => {
    const anchor = sec('2026-12-22T04:00:00Z');
    const now = sec('2026-12-29T07:00:00Z');

    const olderStart = getHitDayWindowSec(anchor, {
      offsetSec: WIB_OFFSET,
      effectiveStartSec: sec('2026-12-18T02:00:00Z'),
      nowSec: now
    });
    assert.equal(olderStart.period1, sec('2026-12-21T17:00:00Z'));

    const nearMidnightStart = getHitDayWindowSec(anchor, {
      offsetSec: WIB_OFFSET,
      effectiveStartSec: sec('2026-12-21T17:02:00Z'),
      nowSec: now
    });
    assert.equal(nearMidnightStart.period1, sec('2026-12-21T17:00:00Z'));
  });

  it('membulatkan period2 ke kelipatan 60 detik di masa kini untuk efisiensi cache worker', () => {
    const anchor = sec('2026-12-29T02:30:00Z');

    const midMin = getHitDayWindowSec(anchor, {
      offsetSec: WIB_OFFSET,
      effectiveStartSec: 0,
      nowSec: sec('2026-12-29T03:15:17Z')
    });
    assert.equal(midMin.period2, sec('2026-12-29T03:17:00Z'));
    assert.equal(midMin.period2 % 60, 0);

    const exactMin = getHitDayWindowSec(anchor, {
      offsetSec: WIB_OFFSET,
      effectiveStartSec: 0,
      nowSec: sec('2026-12-29T03:15:00Z')
    });
    assert.equal(exactMin.period2, sec('2026-12-29T03:16:00Z'));
  });

  it('mengikuti offsetSec bursa non-WIB (EST / UTC-5)', () => {
    const win = getHitDayWindowSec(sec('2026-12-29T02:30:00Z'), {
      offsetSec: EST_OFFSET,
      effectiveStartSec: 0,
      nowSec: sec('2026-12-31T00:00:00Z')
    });

    assert.equal(win.ymd, '2026-12-28');
    assert.equal(win.period1, sec('2026-12-28T05:00:00Z'));
    assert.equal(win.period2, sec('2026-12-29T05:05:00Z'));
  });

  it('jatuh ke nowSec bila anchorSec kosong atau tidak valid', () => {
    const now = sec('2026-12-29T03:10:00Z');
    const win = getHitDayWindowSec(0, { offsetSec: WIB_OFFSET, nowSec: now });
    assert.equal(win.ymd, '2026-12-29');
    assert.equal(win.period1, sec('2026-12-28T17:00:00Z'));
    assert.equal(win.period2, sec('2026-12-29T03:11:00Z'));
  });
});

// ==============================================================================
// 4. resolveExactHitAt (termasuk clamping startSec / reopenSec)
// ==============================================================================

describe('resolveExactHitAt', () => {
  const tpLevel = 2400;
  const slLevel = 2200;
  const tpTick = getIdxTickSize(tpLevel);
  const slTick = getIdxTickSize(slLevel);

  it('mengembalikan fallback untuk input kosong, level tidak valid, atau status bukan closed', () => {
    const fb = ms('2026-12-29T02:45:00Z');
    assert.deepEqual(
      resolveExactHitAt({ candles: [], status: 'Target Archived', targetLevel: tpLevel, fallbackHitAt: fb, fallbackSource: 'quote' }),
      { matched: false, hitAt: fb, hitAtSource: 'quote' }
    );
    assert.deepEqual(
      resolveExactHitAt({
        candles: [{ ts: sec('2026-12-29T02:30:00Z'), high: 2500, low: 2300 }],
        status: 'Target Archived',
        targetLevel: 0,
        fallbackHitAt: fb,
        fallbackSource: 'candle_1d'
      }),
      { matched: false, hitAt: fb, hitAtSource: 'candle_1d' }
    );
    assert.deepEqual(
      resolveExactHitAt({
        candles: [{ ts: sec('2026-12-29T02:30:00Z'), high: 2500, low: 2300 }],
        status: 'Active',
        targetLevel: tpLevel,
        fallbackHitAt: fb,
        fallbackSource: 'quote'
      }),
      { matched: false, hitAt: fb, hitAtSource: 'quote' }
    );
  });

  it('mengurutkan candle tidak berurutan, melewati OHLC rusak, dan mengambil tembusan pertama', () => {
    const candles = [
      { ts: sec('2026-12-29T02:35:00Z'), high: tpLevel + tpTick * 3, low: 2350 },
      { ts: sec('2026-12-29T02:29:00Z'), high: NaN, low: 2300 },
      { ts: sec('2026-12-29T02:30:00Z'), high: tpLevel + tpTick, low: 2320 },
      { ts: sec('2026-12-29T02:28:00Z'), high: tpLevel, low: 2310 }
    ];

    const res = resolveExactHitAt({
      candles,
      status: 'Target Archived',
      targetLevel: tpLevel,
      isLong: true,
      isIdx: true,
      requireBreakOneTickTP: true,
      source: 'candle_1m'
    });

    assert.equal(res.matched, true);
    assert.equal(res.hitAt, ms('2026-12-29T02:30:00Z'));
    assert.equal(res.hitAtSource, 'candle_1m');
  });

  it('menghormati requireBreakOneTickTP = false pada sentuhan tepat', () => {
    const res = resolveExactHitAt({
      candles: [{ ts: sec('2026-12-29T02:28:00Z'), high: tpLevel, low: 2310 }],
      status: 'Target Archived',
      targetLevel: tpLevel,
      isLong: true,
      isIdx: true,
      requireBreakOneTickTP: false,
      source: 'candle_1m'
    });
    assert.equal(res.matched, true);
    assert.equal(res.hitAt, ms('2026-12-29T02:28:00Z'));
  });

  it('mengunci level exit BEP/SL (Long) dan membedakan sentuhan tepat vs tembus 1 tick', () => {
    const candles = [
      { ts: sec('2026-12-29T02:10:00Z'), high: 2320, low: slLevel },
      { ts: sec('2026-12-29T02:12:00Z'), high: 2310, low: slLevel - slTick }
    ];

    const strictRes = resolveExactHitAt({
      candles,
      status: 'Hit Stoploss',
      targetLevel: slLevel,
      isLong: true,
      isIdx: true,
      requireBreakOneTickSL: true,
      source: 'candle_1m'
    });
    assert.equal(strictRes.matched, true);
    assert.equal(strictRes.hitAt, ms('2026-12-29T02:12:00Z'));

    const bepAvg = 2300;
    const bepTick = getIdxTickSize(bepAvg);
    const bepRes = resolveExactHitAt({
      candles: [
        { ts: sec('2026-12-29T02:20:00Z'), high: 2320, low: bepAvg },
        { ts: sec('2026-12-29T02:24:00Z'), high: 2310, low: bepAvg - bepTick }
      ],
      status: 'Hit Stoploss',
      targetLevel: bepAvg,
      isLong: true,
      isIdx: true,
      requireBreakOneTickSL: true,
      source: 'candle_1m'
    });
    assert.equal(bepRes.matched, true);
    assert.equal(bepRes.hitAt, ms('2026-12-29T02:24:00Z'));
    assert.equal(bepRes.hitAtSource, 'candle_1m');
  });

  it('mendukung arah Short untuk TP dan SL', () => {
    const shortTp = resolveExactHitAt({
      candles: [
        { ts: sec('2026-12-29T02:10:00Z'), high: 2300, low: slLevel },
        { ts: sec('2026-12-29T02:11:00Z'), high: 2290, low: slLevel - slTick }
      ],
      status: 'Target Archived',
      targetLevel: slLevel,
      isLong: false,
      isIdx: true,
      requireBreakOneTickTP: true,
      source: 'candle_5m'
    });
    assert.equal(shortTp.matched, true);
    assert.equal(shortTp.hitAt, ms('2026-12-29T02:11:00Z'));

    const shortSl = resolveExactHitAt({
      candles: [
        { ts: sec('2026-12-29T02:10:00Z'), high: tpLevel, low: 2300 },
        { ts: sec('2026-12-29T02:13:00Z'), high: tpLevel + tpTick, low: 2350 }
      ],
      status: 'Hit Stoploss',
      targetLevel: tpLevel,
      isLong: false,
      isIdx: true,
      requireBreakOneTickSL: true,
      source: 'candle_5m'
    });
    assert.equal(shortSl.matched, true);
    assert.equal(shortSl.hitAt, ms('2026-12-29T02:13:00Z'));
  });

  it('memfilter candle intraday terhadap startSec dan reopenSec (dengan pembulatan Math.ceil)', () => {
    const candles = [
      { ts: sec('2026-12-29T02:00:00Z'), high: tpLevel + tpTick * 2, low: 2300 },
      { ts: sec('2026-12-29T02:30:00Z'), high: tpLevel + tpTick * 2, low: 2300 },
      { ts: sec('2026-12-29T03:00:00Z'), high: tpLevel + tpTick * 2, low: 2300 },
      { ts: sec('2026-12-29T03:01:00Z'), high: tpLevel + tpTick * 2, low: 2300 }
    ];

    const res = resolveExactHitAt({
      candles,
      status: 'Target Archived',
      targetLevel: tpLevel,
      isLong: true,
      isIdx: true,
      isDaily: false,
      startSec: sec('2026-12-29T02:15:00Z'),
      reopenSec: sec('2026-12-29T03:00:00Z') + 0.2,
      source: 'candle_1m'
    });

    assert.equal(res.matched, true);
    assert.equal(res.hitAt, ms('2026-12-29T03:01:00Z'));
  });

  it('melakukan clamping tanggal harian (isDaily) ke startSec dan reopenSec tanpa menggeser hari berikutnya', () => {
    const dailyCandles = [
      { ts: sec('2026-12-21T02:00:00Z'), high: tpLevel + 50, low: 2300 },
      { ts: sec('2026-12-22T02:00:00Z'), high: tpLevel + 50, low: 2300 }
    ];

    const clampedStart = resolveExactHitAt({
      candles: dailyCandles,
      status: 'Target Archived',
      targetLevel: tpLevel,
      isLong: true,
      isIdx: true,
      isDaily: true,
      offsetSec: WIB_OFFSET,
      startSec: sec('2026-12-22T03:30:00Z'),
      source: 'candle_1d'
    });
    assert.equal(clampedStart.matched, true);
    assert.equal(clampedStart.hitAt, ms('2026-12-22T03:30:00Z'));

    const clampedReopen = resolveExactHitAt({
      candles: dailyCandles,
      status: 'Target Archived',
      targetLevel: tpLevel,
      isLong: true,
      isIdx: true,
      isDaily: true,
      offsetSec: WIB_OFFSET,
      startSec: sec('2026-12-22T03:30:00Z'),
      reopenSec: sec('2026-12-22T06:45:00Z'),
      source: 'candle_1d'
    });
    assert.equal(clampedReopen.matched, true);
    assert.equal(clampedReopen.hitAt, ms('2026-12-22T06:45:00Z'));

    const nextDayRes = resolveExactHitAt({
      candles: [
        { ts: sec('2026-12-22T02:00:00Z'), high: 2350, low: 2300 },
        { ts: sec('2026-12-23T02:00:00Z'), high: tpLevel + 50, low: 2320 }
      ],
      status: 'Target Archived',
      targetLevel: tpLevel,
      isLong: true,
      isIdx: true,
      isDaily: true,
      offsetSec: WIB_OFFSET,
      startSec: sec('2026-12-22T03:30:00Z'),
      reopenSec: sec('2026-12-22T06:45:00Z'),
      source: 'candle_1d'
    });
    assert.equal(nextDayRes.matched, true);
    assert.equal(nextDayRes.hitAt, ms('2026-12-23T02:00:00Z'));
  });

  it('mempertahankan fallback bila tidak ada candle yang menembus level (mis. bar 1m belum flush)', () => {
    const fallbackMs = ms('2026-12-29T02:40:00Z');
    const res = resolveExactHitAt({
      candles: [{ ts: sec('2026-12-29T02:39:00Z'), high: tpLevel - 10, low: 2300 }],
      status: 'Target Archived',
      targetLevel: tpLevel,
      isLong: true,
      isIdx: true,
      source: 'candle_1m',
      fallbackHitAt: fallbackMs,
      fallbackSource: 'quote'
    });

    assert.deepEqual(res, { matched: false, hitAt: fallbackMs, hitAtSource: 'quote' });
  });
});

// ==============================================================================
// 5. Integrasi evaluateTargetStatus: clamping, StatusLocked, manual, & HitAtSource
// ==============================================================================

describe('evaluateTargetStatus integration', () => {
  it('melakukan clamping candle harian 1d yang lebih awal dari jam buka startSec (07:00 WIB -> 09:00 WIB)', () => {
    const item = baseItem({ StartDate: '2026-12-22' });
    const quote = baseQuote({
      marketTime: ms('2026-12-22T09:00:00Z'),
      rawCandlesInterval: '1d',
      rawCandlesIsIntraday: false,
      rawCandles: [
        { ts: sec('2026-12-22T00:00:00Z'), open: 2300, high: 2450, low: 2290, close: 2420 }
      ]
    });

    const evalInfo = evaluateTargetStatus(item, quote, null, {});
    assert.equal(evalInfo.status, 'Target Archived');
    assert.equal(evalInfo.hitAt, ms('2026-12-22T02:00:00Z'));
    assert.equal(evalInfo.hitAtSource, 'candle_1d');
  });

  it('menahan candle harian hari reopen bila c.ts < reopenSec, dan memicu pada candle hari berikutnya', () => {
    const item = baseItem({
      StartDate: '2026-12-22',
      reopenedAt: ms('2026-12-22T06:30:00Z')
    });

    const sameDayOnly = baseQuote({
      marketTime: ms('2026-12-22T09:00:00Z'),
      rawCandlesInterval: '1d',
      rawCandlesIsIntraday: false,
      rawCandles: [
        { ts: sec('2026-12-22T02:00:00Z'), open: 2300, high: 2450, low: 2290, close: 2420 }
      ]
    });
    const resSameDay = evaluateTargetStatus(item, sameDayOnly, null, {});
    assert.equal(resSameDay.status, 'Ongoing');
    assert.equal(resSameDay.hitAtSource, null);

    const withNextDay = baseQuote({
      marketTime: ms('2026-12-23T09:00:00Z'),
      rawCandlesInterval: '1d',
      rawCandlesIsIntraday: false,
      rawCandles: [
        { ts: sec('2026-12-22T02:00:00Z'), open: 2300, high: 2450, low: 2290, close: 2420 },
        { ts: sec('2026-12-23T02:00:00Z'), open: 2350, high: 2450, low: 2340, close: 2430 }
      ]
    });
    const resNextDay = evaluateTargetStatus(item, withNextDay, null, {});
    assert.equal(resNextDay.status, 'Target Archived');
    assert.equal(resNextDay.hitAt, ms('2026-12-23T02:00:00Z'));
    assert.equal(resNextDay.hitAtSource, 'candle_1d');
  });

  it('memfilter candle intraday 15m sebelum reopenedAt dan meneruskan hitAtSource candle_15m', () => {
    const item = baseItem({
      StartDate: '2026-12-22',
      reopenedAt: ms('2026-12-22T02:30:00Z')
    });
    const quote = baseQuote({
      marketTime: ms('2026-12-22T03:00:00Z'),
      rawCandlesInterval: '15m',
      rawCandlesIsIntraday: true,
      rawCandles: [
        { ts: sec('2026-12-22T02:15:00Z'), open: 2300, high: 2450, low: 2290, close: 2420 },
        { ts: sec('2026-12-22T02:30:00Z'), open: 2350, high: 2450, low: 2340, close: 2430 }
      ]
    });

    const evalInfo = evaluateTargetStatus(item, quote, null, {});
    assert.equal(evalInfo.status, 'Target Archived');
    assert.equal(evalInfo.hitAt, ms('2026-12-22T02:30:00Z'));
    assert.equal(evalInfo.hitAtSource, 'candle_15m');
  });

  it('menandai fallback liveTimestamp sebagai hitAtSource = quote', () => {
    const liveMs = ms('2026-12-29T02:37:00Z');
    const item = baseItem({ StartDate: '' });
    const quote = baseQuote({
      price: 2450,
      dayHigh: 2450,
      marketTime: liveMs,
      rawCandles: []
    });

    const evalInfo = evaluateTargetStatus(item, quote, null, {});
    assert.equal(evalInfo.status, 'Target Archived');
    assert.equal(evalInfo.hitAt, liveMs);
    assert.equal(evalInfo.hitAtSource, 'quote');
  });

  it('mempertahankan HitAt & HitAtSource pada StatusLocked untuk TP dan SL non-BEP', () => {
    const savedAt = ms('2026-12-22T02:31:00Z');

    const lockedTp = evaluateTargetStatus(
      baseItem({
        Status: 'Target Archived',
        StatusLocked: true,
        HitAt: savedAt,
        HitAtSource: 'candle_5m'
      }),
      null,
      null,
      {}
    );
    assert.equal(lockedTp.status, 'Target Archived');
    assert.equal(lockedTp.hitAt, savedAt);
    assert.equal(lockedTp.hitAtSource, 'candle_5m');

    const lockedSl = evaluateTargetStatus(
      baseItem({
        Status: 'Hit Stoploss',
        StatusLocked: true,
        HitReason: 'Manual',
        HitAt: savedAt
      }),
      null,
      null,
      {}
    );
    assert.equal(lockedSl.status, 'Hit Stoploss');
    assert.equal(lockedSl.hitAt, savedAt);
    assert.equal(lockedSl.hitAtSource, 'manual');
  });

  it('mempertahankan HitAt & HitAtSource pada buildManualResult TP dan compatibleArchived', () => {
    const savedAt = ms('2026-12-22T02:45:00Z');
    const item = baseItem({
      Status: 'Target Archived',
      StatusLocked: false,
      HitAt: savedAt,
      HitReason: 'Manual'
    });

    const manualTp = evaluateTargetStatus(item, null, null, {});
    assert.equal(manualTp.status, 'Target Archived');
    assert.equal(manualTp.hitAt, savedAt);
    assert.equal(manualTp.hitAtSource, 'manual');

    const baseArch = {
      status: 'Target Archived',
      hitPrice: 2420,
      hitAt: savedAt,
      hitReason: 'TP',
      targetLevel: 2400,
      entryLevel: 2300,
      tpLevel: 2400,
      slLevel: 2200,
      startDate: normalizeStartDateKey('2026-12-22')
    };

    const activeItem = baseItem();
    assert.equal(evaluateTargetStatus(activeItem, null, baseArch, {}).hitAtSource, 'legacy');
    assert.equal(
      evaluateTargetStatus(activeItem, null, { ...baseArch, hitAtSource: 'candle_1m' }, {}).hitAtSource,
      'candle_1m'
    );
    assert.equal(
      evaluateTargetStatus(activeItem, null, { ...baseArch, hitReason: 'Manual' }, {}).hitAtSource,
      'manual'
    );
  });
});
