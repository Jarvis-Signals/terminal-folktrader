#!/usr/bin/env node
/**
 * test_hitat_fetch_v2.mjs
 * Pengujian unit Node.js dengan mock fetch untuk fetchRefinedHitAt()
 * (fallback 1m -> 5m -> 15m, pendingCandle, exhausted, error jaringan)
 * serta cooldown & guard shouldTryRefineHitAt() langsung dari zip hasil patch.
 *
 * Cara menjalankan:
 *   node --test test_hitat_fetch_v2.mjs
 *   ZIP_PATH=terminal-folktrader-v1.5.6-hitat-v2.zip node --test test_hitat_fetch_v2.mjs
 *   node --test test_hitat_v2.mjs test_hitat_fetch_v2.mjs
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const DEFAULT_ZIP_CANDIDATES = [
  'terminal-folktrader-v1.5.6-hitat-v2.zip',
  'terminal-folktrader-v1.5.6-chart-patched-v2-hitat-v2.zip',
  'terminal-folktrader-v1.5.6-patched-v2-hitat-v2.zip',
  'terminal-folktrader-v1.5.6-chart-patched-v2.zip'
];

const MOCK_PROXY_URL = 'https://mock-yahoo-proxy.workers.dev';
const WIB_OFFSET = 7 * 3600;
const DAY_MS = 86400 * 1000;
const ms = (iso) => Date.parse(iso);
const sec = (iso) => Math.floor(Date.parse(iso) / 1000);

// ==============================================================================
// Pure-JS ZIP reader (STORE & DEFLATE, tanpa dependensi eksternal)
// ==============================================================================

function resolveZipPath() {
  if (process.env.ZIP_PATH) {
    const p = path.resolve(process.env.ZIP_PATH);
    if (!fs.existsSync(p)) throw new Error(`ZIP_PATH tidak ditemukan: ${p}`);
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
  if (buf.length < 22) throw new Error(`File zip terlalu kecil / rusak: ${zipFilePath}`);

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
  if (eocdOffset === -1) throw new Error(`Header EOCD ZIP tidak ditemukan di ${zipFilePath}`);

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
      if (dataEnd > buf.length) throw new Error(`Data terpotong untuk ${name}`);

      const compData = buf.subarray(dataStart, dataEnd);
      const out = meta.method === 0
        ? Buffer.from(compData)
        : meta.method === 8
          ? zlib.inflateRawSync(compData)
          : (() => { throw new Error(`Metode kompresi tidak didukung (${meta.method}) pada ${name}`); })();

      if (out.length !== meta.uncompSize) {
        throw new Error(`Ukuran hasil ekstrak tidak cocok untuk ${name}`);
      }
      return out;
    }
  };
}

function rewriteProxyUrl(configText, proxyUrl) {
  return configText.replace(
    /YAHOO_PROXY_URL\s*:\s*(['"`])[^'"`]*\1/,
    `YAHOO_PROXY_URL: '${proxyUrl}'`
  );
}

function loadModulesFromZip(zipFilePath) {
  const zip = readZipEntries(zipFilePath);
  const apiEntry = zip.names.find((n) => n.endsWith('shared/js/api.js'));
  const utilsEntry = zip.names.find((n) => n.endsWith('shared/js/utils.js'));
  if (!apiEntry || !utilsEntry) {
    throw new Error(`shared/js/api.js atau shared/js/utils.js tidak ditemukan di ${zipFilePath}`);
  }

  const prefix = utilsEntry.slice(0, -'shared/js/utils.js'.length);
  const sharedDirPrefix = `${prefix}shared/js/`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'folktrader-hitat-fetch-'));
  fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ type: 'module' }));

  for (const name of zip.names) {
    if (name.startsWith(sharedDirPrefix) && name.endsWith('.js')) {
      const rel = name.slice(prefix.length);
      const dest = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      let content = zip.read(name);
      if (name.endsWith('shared/js/config.js')) {
        content = Buffer.from(rewriteProxyUrl(content.toString('utf8'), MOCK_PROXY_URL), 'utf8');
      }
      fs.writeFileSync(dest, content);
    }
  }

  const userConfigEntry = `${prefix}apps/user/js/config.js`;
  if (zip.names.includes(userConfigEntry)) {
    const patchedConfig = rewriteProxyUrl(zip.read(userConfigEntry).toString('utf8'), MOCK_PROXY_URL);
    const appCfgDest = path.join(tmpDir, 'apps/user/js/config.js');
    fs.mkdirSync(path.dirname(appCfgDest), { recursive: true });
    fs.writeFileSync(appCfgDest, patchedConfig, 'utf8');

    const apiSrc = zip.read(apiEntry).toString('utf8');
    const sharedCfgDest = path.join(tmpDir, 'shared/js/config.js');
    if (/from\s+['"]\.\/config\.js['"]/.test(apiSrc) && !fs.existsSync(sharedCfgDest)) {
      fs.writeFileSync(sharedCfgDest, patchedConfig, 'utf8');
    }
  }

  return {
    zip,
    prefix,
    tmpDir,
    apiEntry,
    utilsEntry,
    apiFile: path.join(tmpDir, 'shared/js/api.js'),
    utilsFile: path.join(tmpDir, 'shared/js/utils.js')
  };
}

function loadRefineGateFromApp(zip, appEntry, { HIT_AT_SOURCE_RANK, getHitAtSourceRank }) {
  const src = zip.read(appEntry).toString('utf8').replace(/\r\n/g, '\n');
  const maxAttemptsMatch = src.match(/const\s+HIT_AT_MAX_ATTEMPTS\s*=\s*(\d+)\s*;/);
  if (!maxAttemptsMatch) {
    throw new Error(`HIT_AT_MAX_ATTEMPTS tidak ditemukan di ${appEntry}`);
  }
  const fnStart = src.indexOf('function shouldTryRefineHitAt(');
  if (fnStart === -1) {
    throw new Error(`function shouldTryRefineHitAt tidak ditemukan di ${appEntry}`);
  }
  const bodyOpen = src.indexOf('{', fnStart);
  let depth = 0;
  let fnEnd = -1;
  for (let i = bodyOpen; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) {
        fnEnd = i + 1;
        break;
      }
    }
  }
  if (fnEnd === -1) {
    throw new Error(`Kurung kurawal shouldTryRefineHitAt tidak seimbang di ${appEntry}`);
  }

  const snippet =
    `const HIT_AT_MAX_ATTEMPTS = ${maxAttemptsMatch[1]};\n` +
    `${src.slice(fnStart, fnEnd)}\n` +
    'shouldTryRefineHitAt;';

  return {
    maxAttempts: Number(maxAttemptsMatch[1]),
    shouldTryRefineHitAt: vm.runInNewContext(snippet, {
      HIT_AT_SOURCE_RANK,
      getHitAtSourceRank,
      Date
    })
  };
}

// ==============================================================================
// Mock fetch helpers
// ==============================================================================

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function makeYahooChartJson({
  symbol = 'ADRO.JK',
  candles = [],
  offsetSec = WIB_OFFSET,
  marketTimeSec = null
} = {}) {
  const last = candles[candles.length - 1];
  return {
    chart: {
      result: [
        {
          meta: {
            symbol,
            currency: symbol.endsWith('.JK') ? 'IDR' : 'USD',
            gmtoffset: offsetSec,
            regularMarketPrice: last?.close ?? 2300,
            regularMarketTime: marketTimeSec ?? last?.ts ?? sec('2026-12-29T07:00:00Z')
          },
          timestamp: candles.map((c) => c.ts),
          indicators: {
            quote: [
              {
                open: candles.map((c) => (Number.isFinite(c.open) ? c.open : c.low ?? 2300)),
                high: candles.map((c) => c.high),
                low: candles.map((c) => c.low),
                close: candles.map((c) => (Number.isFinite(c.close) ? c.close : c.high ?? 2300)),
                volume: candles.map((c) => (Number.isFinite(c.volume) ? c.volume : 1000))
              }
            ]
          }
        }
      ],
      error: null
    }
  };
}

async function withMockFetch(handler, fn) {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url));
    const reqInfo = {
      rawUrl: String(url),
      symbol: parsed.searchParams.get('symbol'),
      interval: parsed.searchParams.get('interval'),
      period1: parsed.searchParams.get('period1'),
      period2: parsed.searchParams.get('period2'),
      range: parsed.searchParams.get('range'),
      init
    };
    calls.push(reqInfo);
    return handler(reqInfo, calls.length - 1);
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = origFetch;
  }
}

// ==============================================================================
// Bootstrap modul dari zip
// ==============================================================================

const zipPath = resolveZipPath();
const env = loadModulesFromZip(zipPath);

let api;
let utils;
try {
  utils = await import(pathToFileURL(env.utilsFile).href);
  api = await import(pathToFileURL(env.apiFile).href);
} catch (err) {
  fs.rmSync(env.tmpDir, { recursive: true, force: true });
  throw err;
}

after(() => {
  fs.rmSync(env.tmpDir, { recursive: true, force: true });
});

for (const name of ['fetchRefinedHitAt', 'isYahooProxyConfigured']) {
  if (!(name in api)) {
    fs.rmSync(env.tmpDir, { recursive: true, force: true });
    throw new Error(`Export '${name}' tidak ditemukan di ${env.apiEntry}. Pastikan arsip sudah dipatch.`);
  }
}

const { fetchRefinedHitAt, isYahooProxyConfigured } = api;
const { HIT_AT_SOURCE_RANK, getHitAtSourceRank, getIdxTickSize } = utils;

const appEntries = [
  `${env.prefix}apps/user/js/app.js`,
  `${env.prefix}apps/admin/js/app.js`
].filter((e) => env.zip.names.includes(e));

console.log(`Menguji arsip: ${zipPath} (${env.apiEntry})`);

// ==============================================================================
// 1. Konfigurasi & early exit (0 panggilan fetch)
// ==============================================================================

describe('fetchRefinedHitAt - konfigurasi & early exit', { concurrency: 1 }, () => {
  const nowSec = sec('2026-12-29T07:00:00Z');

  it('menganggap proxy mock terkonfigurasi aktif', () => {
    assert.equal(isYahooProxyConfigured(), true);
  });

  it('tidak memanggil fetch untuk input tidak valid, sumber terminal, atau window kosong', async () => {
    const cases = [
      { label: 'symbol kosong', params: { symbol: '', status: 'Target Archived', targetLevel: 2400 } },
      { label: 'targetLevel <= 0', params: { symbol: 'ADRO.JK', status: 'Target Archived', targetLevel: 0 } },
      { label: 'targetLevel NaN', params: { symbol: 'ADRO.JK', status: 'Target Archived', targetLevel: NaN } },
      { label: 'sudah candle_1m', params: { symbol: 'ADRO.JK', status: 'Target Archived', targetLevel: 2400, currentHitAtSource: 'candle_1m' } },
      { label: 'sumber manual', params: { symbol: 'ADRO.JK', status: 'Target Archived', targetLevel: 2400, currentHitAtSource: 'manual' } },
      {
        label: 'period2 <= period1 (startSec melewati akhir hari hit)',
        params: {
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: 2400,
          currentHitAt: ms('2026-12-22T02:30:00Z'),
          startSec: sec('2026-12-23T02:00:00Z'),
          currentHitAtSource: 'candle_1d'
        }
      },
      {
        label: 'umur > 59 hari (di luar retensi intraday Yahoo)',
        params: {
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: 2400,
          currentHitAt: ms('2026-12-29T07:00:00Z') - 60 * DAY_MS,
          currentHitAtSource: 'candle_1d'
        }
      },
      {
        label: 'umur 10 hari dan sudah candle_5m (1m sudah lewat batas 7 hari)',
        params: {
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: 2400,
          currentHitAt: ms('2026-12-29T07:00:00Z') - 10 * DAY_MS,
          currentHitAtSource: 'candle_5m'
        }
      }
    ];

    for (const tc of cases) {
      await withMockFetch(
        () => { throw new Error(`fetch seharusnya tidak dipanggil pada kasus: ${tc.label}`); },
        async (calls) => {
          const fallbackAt = tc.params.currentHitAt ?? null;
          const fallbackSrc = tc.params.currentHitAtSource ?? 'quote';
          const res = await fetchRefinedHitAt({ nowSec, ...tc.params });
          assert.equal(calls.length, 0, tc.label);
          assert.deepEqual(
            res,
            {
              upgraded: false,
              pendingCandle: false,
              exhausted: true,
              hitAt: fallbackAt,
              hitAtSource: fallbackSrc
            },
            tc.label
          );
        }
      );
    }
  });
});

// ==============================================================================
// 2. Fallback berjenjang 1m -> 5m -> 15m
// ==============================================================================

describe('fetchRefinedHitAt - fallback 1m -> 5m -> 15m', { concurrency: 1 }, () => {
  const tpLevel = 2400;
  const tpTick = getIdxTickSize(tpLevel);
  const nowSec = sec('2026-12-29T07:00:00Z');

  it('berhenti di tier 1m saat hit ditemukan dan mengirim parameter period1/period2 tanpa range', async () => {
    const startSec = sec('2026-12-29T02:00:00Z');
    const hit1mSec = sec('2026-12-29T02:30:00Z');
    const quoteHitMs = ms('2026-12-29T02:45:00Z');

    await withMockFetch(
      (req) => {
        if (req.interval === '1m') {
          return jsonResponse(makeYahooChartJson({
            candles: [
              { ts: sec('2026-12-29T02:29:00Z'), high: tpLevel, low: 2350 },
              { ts: hit1mSec, high: tpLevel + tpTick, low: 2380 }
            ]
          }));
        }
        throw new Error(`Interval tak terduga: ${req.interval}`);
      },
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          isLong: true,
          startSec,
          isIdx: true,
          currentHitAt: quoteHitMs,
          currentHitAtSource: 'quote',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['1m']);
        assert.equal(calls[0].symbol, 'ADRO.JK');
        assert.equal(calls[0].range, null);
        assert.equal(Number(calls[0].period1), sec('2026-12-29T01:55:00Z'));
        assert.equal(Number(calls[0].period2), sec('2026-12-29T07:01:00Z'));
        assert.deepEqual(res, {
          upgraded: true,
          pendingCandle: false,
          exhausted: true,
          hitAt: hit1mSec * 1000,
          hitAtSource: 'candle_1m'
        });
      }
    );
  });

  it('fallback 1m (kosong) -> 5m (hit) pada ageDays <= 7 dan membiarkan exhausted = false agar 1m tetap bisa di-retry', async () => {
    const anchorMs = ms('2026-12-27T02:00:00Z');
    const hit5mSec = sec('2026-12-27T02:35:00Z');

    await withMockFetch(
      (req) => {
        if (req.interval === '1m') return jsonResponse(makeYahooChartJson({ candles: [] }));
        if (req.interval === '5m') {
          return jsonResponse(makeYahooChartJson({
            candles: [{ ts: hit5mSec, high: tpLevel + tpTick, low: 2350 }]
          }));
        }
        throw new Error(`Interval tak terduga: ${req.interval}`);
      },
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: anchorMs,
          currentHitAtSource: 'candle_1d',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['1m', '5m']);
        assert.deepEqual(res, {
          upgraded: true,
          pendingCandle: false,
          exhausted: false,
          hitAt: hit5mSec * 1000,
          hitAtSource: 'candle_5m'
        });
      }
    );
  });

  it('fallback 1m (HTTP 500) -> 5m (belum tembus) -> 15m (hit)', async () => {
    const anchorMs = ms('2026-12-28T03:00:00Z');
    const hit15mSec = sec('2026-12-28T02:45:00Z');

    await withMockFetch(
      (req) => {
        if (req.interval === '1m') return jsonResponse({ error: 'upstream down' }, 500);
        if (req.interval === '5m') {
          return jsonResponse(makeYahooChartJson({
            candles: [{ ts: sec('2026-12-28T02:35:00Z'), high: tpLevel - tpTick, low: 2320 }]
          }));
        }
        if (req.interval === '15m') {
          return jsonResponse(makeYahooChartJson({
            candles: [{ ts: hit15mSec, high: tpLevel + tpTick, low: 2360 }]
          }));
        }
        throw new Error(`Interval tak terduga: ${req.interval}`);
      },
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: anchorMs,
          currentHitAtSource: 'quote',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['1m', '5m', '15m']);
        assert.deepEqual(res, {
          upgraded: true,
          pendingCandle: false,
          exhausted: false,
          hitAt: hit15mSec * 1000,
          hitAtSource: 'candle_15m'
        });
      }
    );
  });

  it('menangani error JSON Yahoo (chart.error) pada 1m lalu sukses fallback ke 5m', async () => {
    const anchorMs = ms('2026-12-28T03:00:00Z');
    const hit5mSec = sec('2026-12-28T02:30:00Z');

    await withMockFetch(
      (req) => {
        if (req.interval === '1m') {
          return jsonResponse({ chart: { result: null, error: { code: 'Bad Request', description: 'No 1m data' } } });
        }
        if (req.interval === '5m') {
          return jsonResponse(makeYahooChartJson({
            candles: [{ ts: hit5mSec, high: tpLevel + tpTick, low: 2350 }]
          }));
        }
        throw new Error(`Interval tak terduga: ${req.interval}`);
      },
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: anchorMs,
          currentHitAtSource: 'candle_1d',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['1m', '5m']);
        assert.equal(res.upgraded, true);
        assert.equal(res.hitAt, hit5mSec * 1000);
        assert.equal(res.hitAtSource, 'candle_5m');
      }
    );
  });

  it('melewati 1m saat ageDays > 7, menandai exhausted = true setelah 5m hit, dan tidak mengulang tier yang sudah dicapai', async () => {
    const anchorMs = ms('2026-12-19T02:00:00Z');
    const hit5mSec = sec('2026-12-19T02:35:00Z');

    await withMockFetch(
      (req) => {
        if (req.interval === '5m') {
          return jsonResponse(makeYahooChartJson({
            candles: [{ ts: hit5mSec, high: tpLevel + tpTick, low: 2350 }]
          }));
        }
        throw new Error(`Interval tak terduga: ${req.interval}`);
      },
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: anchorMs,
          currentHitAtSource: 'candle_1d',
          nowSec
        });
        assert.deepEqual(calls.map((c) => c.interval), ['5m']);
        assert.equal(res.upgraded, true);
        assert.equal(res.exhausted, true);
        assert.equal(res.hitAtSource, 'candle_5m');
      }
    );

    await withMockFetch(
      () => jsonResponse(makeYahooChartJson({ candles: [] })),
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: anchorMs,
          currentHitAtSource: 'candle_15m',
          nowSec
        });
        assert.deepEqual(calls.map((c) => c.interval), ['5m']);
        assert.equal(res.upgraded, false);
        assert.equal(res.exhausted, true);
      }
    );

    await withMockFetch(
      () => jsonResponse(makeYahooChartJson({ candles: [] })),
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: ms('2026-12-26T02:00:00Z'),
          currentHitAtSource: 'candle_5m',
          nowSec
        });
        assert.deepEqual(calls.map((c) => c.interval), ['1m']);
        assert.equal(res.upgraded, false);
        assert.equal(res.hitAtSource, 'candle_5m');
      }
    );
  });

  it('menghormati reopenSec, arah Short (Hit Stoploss/BEP), requireBreakOneTickSL, dan offsetSec default non-IDX (UTC)', async () => {
    const anchorMs = ms('2026-12-28T23:30:00Z');
    const reopenSec = sec('2026-12-28T23:10:00Z');
    const hitSec = sec('2026-12-28T23:12:00Z');

    await withMockFetch(
      (req) => jsonResponse(makeYahooChartJson({
        symbol: 'AAPL',
        offsetSec: 0,
        candles: [
          { ts: sec('2026-12-28T23:05:00Z'), high: 2450, low: 2300 },
          { ts: sec('2026-12-28T23:11:00Z'), high: 2400, low: 2350 },
          { ts: hitSec, high: 2400 + tpTick, low: 2360 }
        ]
      })),
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'AAPL',
          status: 'Hit Stoploss',
          targetLevel: 2400,
          isLong: false,
          reopenSec,
          isIdx: false,
          requireBreakOneTickSL: true,
          currentHitAt: anchorMs,
          currentHitAtSource: 'quote',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['1m']);
        assert.equal(Number(calls[0].period1), sec('2026-12-28T23:05:00Z'));
        assert.equal(Number(calls[0].period2), sec('2026-12-29T00:05:00Z'));
        assert.equal(res.upgraded, true);
        assert.equal(res.hitAt, hitSec * 1000);
        assert.equal(res.hitAtSource, 'candle_1m');
      }
    );
  });
});

// ==============================================================================
// 3. pendingCandle, exhausted, dan error jaringan
// ==============================================================================

describe('fetchRefinedHitAt - pendingCandle, exhausted, & error jaringan', { concurrency: 1 }, () => {
  const tpLevel = 2400;
  const nowSec = sec('2026-12-29T07:00:00Z');

  it('mengembalikan pendingCandle = true pada hari ini bila seluruh tier kosong/belum tembus (bar 1m belum flush)', async () => {
    const fallbackMs = ms('2026-12-29T06:55:00Z');

    await withMockFetch(
      () => jsonResponse(makeYahooChartJson({
        candles: [{ ts: sec('2026-12-29T06:54:00Z'), high: tpLevel - 10, low: 2300 }]
      })),
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: fallbackMs,
          currentHitAtSource: 'quote',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['1m', '5m', '15m']);
        assert.deepEqual(res, {
          upgraded: false,
          pendingCandle: true,
          exhausted: false,
          hitAt: fallbackMs,
          hitAtSource: 'quote'
        });
      }
    );
  });

  it('mengembalikan pendingCandle = false & exhausted = false saat seluruh tier gagal jaringan (hari ini)', async () => {
    const fallbackMs = ms('2026-12-29T06:55:00Z');

    await withMockFetch(
      () => { throw new TypeError('fetch failed'); },
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: fallbackMs,
          currentHitAtSource: 'quote',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['1m', '5m', '15m']);
        assert.deepEqual(res, {
          upgraded: false,
          pendingCandle: false,
          exhausted: false,
          hitAt: fallbackMs,
          hitAtSource: 'quote'
        });
      }
    );
  });

  it('menandai exhausted = true saat umur 1-7 hari bila seluruh tier 200 tanpa breach dan tanpa error jaringan', async () => {
    const fallbackMs = ms('2026-12-26T02:00:00Z');

    await withMockFetch(
      () => jsonResponse(makeYahooChartJson({ candles: [] })),
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: fallbackMs,
          currentHitAtSource: 'candle_1d',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['1m', '5m', '15m']);
        assert.deepEqual(res, {
          upgraded: false,
          pendingCandle: false,
          exhausted: true,
          hitAt: fallbackMs,
          hitAtSource: 'candle_1d'
        });
      }
    );
  });

  it('menandai exhausted = true saat umur > 7 hari tanpa breach dan tanpa error jaringan', async () => {
    const fallbackMs = ms('2026-12-19T02:00:00Z');

    await withMockFetch(
      () => jsonResponse(makeYahooChartJson({ candles: [] })),
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: fallbackMs,
          currentHitAtSource: 'candle_1d',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['5m', '15m']);
        assert.deepEqual(res, {
          upgraded: false,
          pendingCandle: false,
          exhausted: true,
          hitAt: fallbackMs,
          hitAtSource: 'candle_1d'
        });
      }
    );
  });

  it('menahan exhausted = false saat umur > 7 hari bila terjadi error jaringan pada salah satu tier', async () => {
    const fallbackMs = ms('2026-12-19T02:00:00Z');

    await withMockFetch(
      (req) => {
        if (req.interval === '5m') return jsonResponse({ error: 'rate limit' }, 503);
        return jsonResponse(makeYahooChartJson({ candles: [] }));
      },
      async (calls) => {
        const res = await fetchRefinedHitAt({
          symbol: 'ADRO.JK',
          status: 'Target Archived',
          targetLevel: tpLevel,
          currentHitAt: fallbackMs,
          currentHitAtSource: 'candle_1d',
          nowSec
        });

        assert.deepEqual(calls.map((c) => c.interval), ['5m', '15m']);
        assert.deepEqual(res, {
          upgraded: false,
          pendingCandle: false,
          exhausted: false,
          hitAt: fallbackMs,
          hitAtSource: 'candle_1d'
        });
      }
    );
  });
});

// ==============================================================================
// 4. Cooldown, batas percobaan, dan guard shouldTryRefineHitAt (user & admin)
// ==============================================================================

describe('shouldTryRefineHitAt - cooldown & guard (user + admin app.js)', () => {
  const nowMs = ms('2026-12-29T07:00:00Z');
  const activeItem = { StatusLocked: false, HitReason: 'TP' };
  const baseRec = (overrides = {}) => ({
    status: 'Target Archived',
    hitReason: 'TP',
    hitAt: nowMs - 3600 * 1000,
    hitAtSource: 'quote',
    hitAtRefineAttempts: 0,
    hitAtLastTriedAt: 0,
    hitAtExhausted: false,
    ...overrides
  });

  it('menemukan shouldTryRefineHitAt di apps/user dan apps/admin', () => {
    assert.ok(appEntries.length >= 1, 'Tidak menemukan app.js di dalam zip');
  });

  for (const appEntry of appEntries) {
    const label = appEntry.includes('/admin/') ? 'admin' : 'user';
    const { maxAttempts, shouldTryRefineHitAt } = loadRefineGateFromApp(env.zip, appEntry, {
      HIT_AT_SOURCE_RANK,
      getHitAtSourceRank
    });

    it(`[${label}] menolak record terkunci, manual, non-closed, exhausted, candle_1m, atau > 59 hari`, () => {
      assert.equal(shouldTryRefineHitAt(baseRec(), { StatusLocked: true }, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec({ hitReason: 'Manual' }), activeItem, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec(), { StatusLocked: false, HitReason: 'MANUAL' }, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec({ status: 'Active' }), activeItem, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAtExhausted: true }), activeItem, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAtSource: 'candle_1m' }), activeItem, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAtSource: 'manual' }), activeItem, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAt: nowMs - 59.1 * DAY_MS, hitAtSource: 'candle_1d' }), activeItem, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAt: nowMs - 58.9 * DAY_MS, hitAtSource: 'candle_1d' }), activeItem, nowMs), true);
    });

    it(`[${label}] menerapkan cooldown 90 detik untuk hit hari ini (< 1 hari) dan 30 menit untuk hit lampau`, () => {
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAtLastTriedAt: nowMs - 89_999 }), activeItem, nowMs), false);
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAtLastTriedAt: nowMs - 90_000 }), activeItem, nowMs), true);

      const oldHitAt = nowMs - 2 * DAY_MS;
      assert.equal(
        shouldTryRefineHitAt(
          baseRec({ hitAt: oldHitAt, hitAtSource: 'candle_1d', hitAtLastTriedAt: nowMs - (30 * 60 * 1000 - 1) }),
          activeItem,
          nowMs
        ),
        false
      );
      assert.equal(
        shouldTryRefineHitAt(
          baseRec({ hitAt: oldHitAt, hitAtSource: 'candle_1d', hitAtLastTriedAt: nowMs - 30 * 60 * 1000 }),
          activeItem,
          nowMs
        ),
        true
      );
    });

    it(`[${label}] menghormati HIT_AT_MAX_ATTEMPTS (${maxAttempts}) dan mengizinkan retry setelah pendingCandle`, () => {
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAtRefineAttempts: maxAttempts - 1 }), activeItem, nowMs), true);
      assert.equal(shouldTryRefineHitAt(baseRec({ hitAtRefineAttempts: maxAttempts }), activeItem, nowMs), false);

      const afterPending = baseRec({ hitAtRefineAttempts: 0, hitAtLastTriedAt: nowMs });
      assert.equal(shouldTryRefineHitAt(afterPending, activeItem, nowMs + 60_000), false);
      assert.equal(shouldTryRefineHitAt(afterPending, activeItem, nowMs + 91_000), true);
    });
  }
});
