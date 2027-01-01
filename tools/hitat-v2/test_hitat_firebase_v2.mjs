#!/usr/bin/env node
/**
 * test_hitat_firebase_v2.mjs
 * Pengujian unit Node.js untuk memverifikasi canRefineHitAt, paritas HIT_AT_RANK,
 * formatHitAtWib, alreadyClosedSame / isRefiningHitAt, patchData merge parsial,
 * dan penulisan auditLog 'refine_hit_at' vs 'auto_hit' pada:
 *   - apps/user/js/firebase-client.js
 *   - apps/admin/js/firebase-client.js
 * langsung dari zip hasil patch.
 *
 * Cara menjalankan:
 *   node --test test_hitat_firebase_v2.mjs
 *   ZIP_PATH=terminal-folktrader-v1.2.0-hitat-v2.zip node --test test_hitat_firebase_v2.mjs
 *   node --test test_hitat_v2.mjs test_hitat_fetch_v2.mjs test_hitat_firebase_v2.mjs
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
  'terminal-folktrader-v1.2.0-hitat-v2.zip',
  'terminal-folktrader-v1.2.0-chart-patched-v2-hitat-v2.zip',
  'terminal-folktrader-v1.2.0-patched-v2-hitat-v2.zip',
  'terminal-folktrader-v1.2.0-chart-patched-v2.zip'
];

const FIXED_NOW_MS = Date.parse('2026-12-29T07:00:00Z');
const ms = (iso) => Date.parse(iso);

const FULL_PATCH_KEYS = [
  'EffectiveAvg',
  'HitAt',
  'HitAtSource',
  'HitPrice',
  'HitReason',
  'HitTargetLabel',
  'Status',
  'Tab',
  'TargetLevel',
  'auditLog',
  'updatedAt'
];

const REFINE_PATCH_KEYS = ['HitAt', 'HitAtSource', 'auditLog', 'updatedAt'];

const TRACKED_DIFF_FIELDS = [
  'Tab',
  'Status',
  'HitReason',
  'HitTargetLabel',
  'TargetLevel',
  'HitPrice',
  'EffectiveAvg',
  'HitAt',
  'HitAtSource'
];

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

function loadUtilsFromZip(zip) {
  const utilsEntry = zip.names.find((n) => n.endsWith('shared/js/utils.js'));
  if (!utilsEntry) {
    throw new Error('Tidak menemukan shared/js/utils.js di dalam arsip zip.');
  }
  const prefix = utilsEntry.slice(0, -'shared/js/utils.js'.length);
  const sharedDirPrefix = `${prefix}shared/js/`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'folktrader-hitat-fb-'));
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
    prefix,
    tmpDir,
    utilsEntry,
    utilsFile: path.join(tmpDir, 'shared/js/utils.js')
  };
}

// ==============================================================================
// Ekstraktor AST-ringan (string & comment aware) untuk firebase-client.js
// ==============================================================================

function toLocal(val) {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(toLocal);
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = toLocal(v);
  }
  return out;
}

function findMatchingDelimiter(src, openIdx, openChar, closeChar) {
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function extractConstObject(src, constName, fileLabel) {
  const re = new RegExp(`(?:export\\s+)?const\\s+${constName}\\s*=\\s*\\{`);
  const match = re.exec(src);
  if (!match) {
    throw new Error(`const ${constName} tidak ditemukan di ${fileLabel}`);
  }
  const openIdx = match.index + match[0].length - 1;
  const closeIdx = findMatchingDelimiter(src, openIdx, '{', '}');
  if (closeIdx === -1) {
    throw new Error(`Kurung kurawal ${constName} tidak seimbang di ${fileLabel}`);
  }
  const semi = src[closeIdx + 1] === ';' ? ';' : '';
  return `const ${constName} = ${src.slice(openIdx, closeIdx + 1)}${semi}`;
}

function extractNamedFunction(src, fnName, { required = true, fileLabel = '' } = {}) {
  const re = new RegExp(`(?:export\\s+)?function\\s+${fnName}\\s*\\(`);
  const match = re.exec(src);
  if (!match) {
    if (required) throw new Error(`function ${fnName} tidak ditemukan di ${fileLabel}`);
    return null;
  }
  const parenOpen = match.index + match[0].length - 1;
  const parenClose = findMatchingDelimiter(src, parenOpen, '(', ')');
  if (parenClose === -1) {
    throw new Error(`Parameter function ${fnName} tidak seimbang di ${fileLabel}`);
  }
  const bodyOpen = src.indexOf('{', parenClose + 1);
  if (bodyOpen === -1) {
    throw new Error(`Body function ${fnName} tidak ditemukan di ${fileLabel}`);
  }
  const bodyClose = findMatchingDelimiter(src, bodyOpen, '{', '}');
  if (bodyClose === -1) {
    throw new Error(`Body function ${fnName} tidak seimbang di ${fileLabel}`);
  }
  const raw = src.slice(match.index, bodyClose + 1);
  return raw.replace(/^export\s+/, '');
}

function extractSyncBlock(src, fileLabel) {
  const anchor = 'const hitAtMs = toNumOrNull(item.HitAt) || null;';
  const hitAtIdx = src.indexOf(anchor);
  if (hitAtIdx === -1) {
    throw new Error(`Anchor '${anchor}' tidak ditemukan di ${fileLabel}`);
  }

  const lookbackStart = Math.max(0, hitAtIdx - 1800);
  const lookback = src.slice(lookbackStart, hitAtIdx);
  const startMarker = 'const nextStatus = normalizeSignalStatus(item.Status);';
  const relStart = lookback.lastIndexOf(startMarker);
  if (relStart === -1) {
    throw new Error(`Anchor '${startMarker}' tidak ditemukan sebelum hitAtMs di ${fileLabel}`);
  }
  const blockStart = lookbackStart + relStart;

  const ifMarker = 'if (!alreadyClosedSame) {';
  const ifIdx = src.indexOf(ifMarker, hitAtIdx);
  if (ifIdx === -1) {
    throw new Error(`Anchor '${ifMarker}' tidak ditemukan di ${fileLabel}`);
  }
  const ifOpen = src.indexOf('{', ifIdx);
  const ifClose = findMatchingDelimiter(src, ifOpen, '{', '}');
  if (ifClose === -1) {
    throw new Error(`Kurung kurawal '${ifMarker}' tidak seimbang di ${fileLabel}`);
  }

  return {
    block: src.slice(blockStart, ifClose + 1),
    afterBlock: src.slice(ifClose + 1, Math.min(src.length, ifClose + 1800))
  };
}

function loadFirebaseHarness(zip, fbEntry, utils) {
  const src = zip.read(fbEntry).toString('utf8').replace(/\r\n/g, '\n');

  const hitAtRankSrc = extractConstObject(src, 'HIT_AT_RANK', fbEntry);
  const canRefineSrc = extractNamedFunction(src, 'canRefineHitAt', { required: true, fileLabel: fbEntry });
  const formatWibSrc = extractNamedFunction(src, 'formatHitAtWib', { required: true, fileLabel: fbEntry });
  const normalizeClosedTabSrc = extractNamedFunction(src, 'normalizeClosedTab', { required: true, fileLabel: fbEntry });
  const toStringSrc = extractNamedFunction(src, 'toStringOrEmpty', { required: false, fileLabel: fbEntry });
  const toNumSrc = extractNamedFunction(src, 'toNumOrNull', { required: false, fileLabel: fbEntry });
  const { block: syncBlockSrc, afterBlock } = extractSyncBlock(src, fbEntry);

  const fallbackHelpers = [];
  const defaultToString = (v) => (v == null ? '' : String(v));
  const defaultToNum = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  let toStringOrEmpty = defaultToString;
  if (toStringSrc) {
    try {
      const fn = vm.runInNewContext(`${toStringSrc}\ntoStringOrEmpty;`, { Number, String, Boolean });
      fn(null);
      toStringOrEmpty = fn;
    } catch {
      fallbackHelpers.push('toStringOrEmpty');
    }
  } else {
    fallbackHelpers.push('toStringOrEmpty');
  }

  let toNumOrNull = defaultToNum;
  if (toNumSrc) {
    try {
      const fn = vm.runInNewContext(`${toNumSrc}\ntoNumOrNull;`, { Number, String, parsePrice: utils.parsePrice });
      fn('123');
      toNumOrNull = fn;
    } catch {
      fallbackHelpers.push('toNumOrNull');
    }
  } else {
    fallbackHelpers.push('toNumOrNull');
  }

  const pureExports = vm.runInNewContext(
    `${hitAtRankSrc}\n` +
    `${canRefineSrc}\n` +
    `${formatWibSrc}\n` +
    `${normalizeClosedTabSrc}\n` +
    '({ HIT_AT_RANK, canRefineHitAt, formatHitAtWib, normalizeClosedTab });',
    {
      Intl,
      Date,
      Number,
      String,
      normalizeSignalStatus: utils.normalizeSignalStatus,
      toStringOrEmpty
    }
  );

  const HIT_AT_RANK = toLocal(pureExports.HIT_AT_RANK);
  const { canRefineHitAt, formatHitAtWib, normalizeClosedTab } = pureExports;

  const runnerScript = new vm.Script(
    `(function runSyncItem() {\n${syncBlockSrc}\n` +
    'return { nextStatus, nextTab, hitReasonVal, hitTargetLabelVal, targetLevelVal, ' +
    'hitPriceVal, effectiveAvgVal, hitAtMs, hitAtSourceVal, sameCloseState, ' +
    'isRefiningHitAt, alreadyClosedSame, mergedForRecap };\n})();'
  );

  function runSyncBlock({
    item,
    existing,
    docId = 'sig_adro_1',
    sigRef = { path: 'signals/sig_adro_1' },
    user = { uid: 'admin_1', email: 'admin@folktrader.test' },
    nowMs = FIXED_NOW_MS
  }) {
    const ops = [];
    const recapOps = [];
    const recapRef = { path: `recap/${docId}` };
    const tx = {
      set: (ref, data, opts) =>
        (ref === recapRef ? recapOps : ops).push({ type: 'set', ref, data, opts })
    };
    const diffCalls = [];
    const auditCalls = [];

    class MockDate extends Date {
      static now() {
        return nowMs;
      }
    }

    const diffSignalFields = (prev, next) => {
      const prevLocal = toLocal(prev);
      const nextLocal = toLocal(next);
      diffCalls.push({ prev: prevLocal, next: nextLocal });
      const changes = [];
      for (const field of TRACKED_DIFF_FIELDS) {
        const before = prevLocal?.[field] ?? null;
        const afterVal = nextLocal?.[field] ?? null;
        if (before !== afterVal) {
          changes.push({ field, from: before, to: afterVal });
        }
      }
      return changes;
    };

    const buildAuditEntry = (entry) => {
      const localEntry = toLocal(entry);
      auditCalls.push(localEntry);
      return localEntry;
    };

    const appendAuditLog = (prevLog, entry) => [
      ...(Array.isArray(prevLog) ? prevLog.map(toLocal) : []),
      toLocal(entry)
    ];

    const sandbox = {
      item,
      existing,
      docId,
      sigRef,
      user,
      ops,
      tx,
      recapRef,
      isClosedStatus: utils.isClosedStatus || ((st) => st === 'Target Archived' || st === 'Hit Stoploss'),
      toRecapDoc: (doc) => ({ ...doc }),
      Date: MockDate,
      Number,
      String,
      HIT_AT_RANK,
      canRefineHitAt,
      normalizeSignalStatus: utils.normalizeSignalStatus,
      normalizeClosedTab,
      toStringOrEmpty,
      toNumOrNull,
      diffSignalFields,
      buildAuditEntry,
      appendAuditLog
    };

    const rawState = runnerScript.runInNewContext(sandbox);
    return {
      state: toLocal(rawState),
      ops: ops.map((op) => ({
        type: op.type,
        ref: op.ref,
        data: toLocal(op.data),
        opts: toLocal(op.opts)
      })),
      recapOps: recapOps.map((op) => toLocal(op.data)),
      diffCalls,
      auditCalls
    };
  }

  return {
    entry: fbEntry,
    src,
    afterBlock,
    fallbackHelpers,
    HIT_AT_RANK,
    canRefineHitAt,
    formatHitAtWib,
    normalizeClosedTab,
    runSyncBlock
  };
}

// ==============================================================================
// Bootstrap modul dari zip
// ==============================================================================

const zipPath = resolveZipPath();
const zip = readZipEntries(zipPath);
const { prefix, tmpDir, utilsEntry, utilsFile } = loadUtilsFromZip(zip);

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

for (const reqExport of ['HIT_AT_SOURCE_RANK', 'isHitAtUpgrade', 'normalizeSignalStatus']) {
  if (!(reqExport in utils)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(`Export '${reqExport}' tidak ditemukan di ${utilsEntry}. Pastikan zip sudah dipatch.`);
  }
}

const fbTargets = [
  { label: 'user', entry: `${prefix}apps/user/js/firebase-client.js` },
  { label: 'admin', entry: `${prefix}apps/admin/js/firebase-client.js` }
];

const missingTargets = fbTargets.filter((t) => !zip.names.includes(t.entry));
if (missingTargets.length > 0) {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  throw new Error(`File firebase-client.js hilang dari zip: ${missingTargets.map((t) => t.entry).join(', ')}`);
}

const harnesses = fbTargets.map((t) => ({
  label: t.label,
  h: loadFirebaseHarness(zip, t.entry, utils)
}));

console.log(`Menguji arsip: ${zipPath}`);
for (const { label, h } of harnesses) {
  const note = h.fallbackHelpers.length > 0 ? ` (fallback helper: ${h.fallbackHelpers.join(', ')})` : '';
  console.log(`  [${label}] ${h.entry}${note}`);
}

// ==============================================================================
// 1. Verifikasi canRefineHitAt & paritas dengan shared/js/utils.js
// ==============================================================================

describe('firebase-client.js - canRefineHitAt & paritas HIT_AT_RANK', () => {
  const t1 = ms('2026-12-29T02:30:00Z');
  const t2 = ms('2026-12-29T02:31:00Z');

  for (const { label, h } of harnesses) {
    it(`[${label}] HIT_AT_RANK identik dengan HIT_AT_SOURCE_RANK di shared/js/utils.js`, () => {
      assert.deepEqual(h.HIT_AT_RANK, utils.HIT_AT_SOURCE_RANK);
    });

    it(`[${label}] canRefineHitAt selaras penuh dengan isHitAtUpgrade untuk seluruh kombinasi sumber & timestamp`, () => {
      const sources = [
        '',
        'unknown',
        'legacy',
        'asing',
        'candle_1d',
        'quote',
        'candle_60m',
        'candle_1h',
        'candle_30m',
        'candle_15m',
        'candle_5m',
        'candle_2m',
        'candle_1m',
        'manual',
        '  CANDLE_5M  '
      ];
      const prevTimes = [null, 0, -1, t1];
      const nextTimes = [null, 0, -1, NaN, t2];

      for (const pSrc of sources) {
        for (const nSrc of sources) {
          for (const pMs of prevTimes) {
            for (const nMs of nextTimes) {
              const actual = h.canRefineHitAt(pSrc, nSrc, pMs, nMs);
              const expected = utils.isHitAtUpgrade(pSrc, nSrc, pMs, nMs);
              assert.equal(
                actual,
                expected,
                `Mismatch (${label}) untuk prev=(${JSON.stringify(pSrc)}, ${pMs}) -> next=(${JSON.stringify(nSrc)}, ${nMs})`
              );
            }
          }
        }
      }
    });

    it(`[${label}] formatHitAtWib memformat timestamp ke Asia/Jakarta WIB dan mengosongkan input invalid`, () => {
      assert.equal(h.formatHitAtWib(ms('2026-12-29T02:30:00Z')), '2026-12-29 09:30:00 WIB');
      assert.equal(h.formatHitAtWib(null), '');
      assert.equal(h.formatHitAtWib(0), '');
      assert.equal(h.formatHitAtWib(NaN), '');
    });
  }
});

// ==============================================================================
// 2. alreadyClosedSame, isRefiningHitAt, patchData, & auditLog
// ==============================================================================

describe('firebase-client.js - alreadyClosedSame & auditLog refine_hit_at', () => {
  const initialHitMs = ms('2026-12-29T02:00:00Z');
  const refinedHitMs = ms('2026-12-29T02:30:00Z');
  const priorAudit = [
    {
      action: 'auto_hit',
      user: { uid: 'admin_0', email: 'seed@folktrader.test' },
      changes: [{ field: 'Status', from: 'Active', to: 'Target Archived' }]
    }
  ];

  const baseClosedExisting = (overrides = {}) => ({
    Ticker: 'ADRO',
    Status: 'Target Archived',
    Tab: 'Archived',
    HitReason: 'TP',
    HitTargetLabel: 'TP',
    TargetLevel: '2400',
    HitPrice: '2410',
    EffectiveAvg: '2300',
    HitAt: initialHitMs,
    HitAtSource: 'candle_1d',
    auditLog: priorAudit,
    ...overrides
  });

  const baseClosedItem = (overrides = {}) => ({
    Ticker: 'ADRO',
    Status: 'Target Archived',
    Tab: 'Archived',
    HitReason: 'TP',
    HitTargetLabel: 'TP',
    TargetLevel: '2400',
    HitPrice: '2410',
    EffectiveAvg: '2300',
    HitAt: refinedHitMs,
    HitAtSource: 'candle_1m',
    ...overrides
  });

  for (const { label, h } of harnesses) {
    it(`[${label}] initial auto_hit menulis seluruh field, auditLog action='auto_hit', dan merge=true`, () => {
      const sigRef = { path: 'signals/sig_1' };
      const res = h.runSyncBlock({
        existing: {
          Ticker: 'ADRO',
          Status: 'Active',
          Tab: 'Active',
          HitReason: '',
          HitTargetLabel: '',
          TargetLevel: '',
          HitPrice: '',
          EffectiveAvg: '2300',
          HitAt: null,
          HitAtSource: '',
          auditLog: []
        },
        item: baseClosedItem({ HitAt: initialHitMs, HitAtSource: 'candle_1d' }),
        sigRef
      });

      assert.equal(res.state.sameCloseState, false);
      assert.equal(res.state.isRefiningHitAt, false);
      assert.equal(res.state.alreadyClosedSame, false);
      assert.equal(res.ops.length, 1);
      assert.equal(res.ops[0].type, 'set');
      assert.equal(res.ops[0].ref, sigRef);
      assert.deepEqual(res.ops[0].opts, { merge: true });
      assert.deepEqual(Object.keys(res.ops[0].data).sort(), FULL_PATCH_KEYS);
      assert.equal(res.ops[0].data.updatedAt, FIXED_NOW_MS);
      assert.equal(res.auditCalls.length, 1);
      assert.equal(res.auditCalls[0].action, 'auto_hit');
      assert.equal(res.ops[0].data.auditLog.length, 1);
      assert.equal(res.ops[0].data.auditLog[0].action, 'auto_hit');
      assert.equal(res.state.mergedForRecap.HitAtSource, 'candle_1d');
    });

    it(`[${label}] refine candle_1d -> candle_1m memicu isRefiningHitAt, patchData parsial, dan auditLog 'refine_hit_at'`, () => {
      const sigRef = { path: 'signals/sig_2' };
      const existing = baseClosedExisting();
      const item = baseClosedItem({ HitPrice: '2499' });

      const res = h.runSyncBlock({ existing, item, sigRef });

      assert.equal(res.state.sameCloseState, true);
      assert.equal(res.state.isRefiningHitAt, true);
      assert.equal(res.state.alreadyClosedSame, false);

      assert.equal(res.ops.length, 1);
      assert.equal(res.ops[0].type, 'set');
      assert.equal(res.ops[0].ref, sigRef);
      assert.deepEqual(res.ops[0].opts, { merge: true });
      assert.deepEqual(Object.keys(res.ops[0].data).sort(), REFINE_PATCH_KEYS);
      assert.equal(res.ops[0].data.HitAt, refinedHitMs);
      assert.equal(res.ops[0].data.HitAtSource, 'candle_1m');
      assert.equal(res.ops[0].data.updatedAt, FIXED_NOW_MS);

      assert.equal(res.diffCalls.length, 1);
      assert.equal(res.diffCalls[0].next.HitAt, refinedHitMs);
      assert.equal(res.diffCalls[0].next.HitAtSource, 'candle_1m');

      assert.equal(res.auditCalls.length, 1);
      assert.equal(res.auditCalls[0].action, 'refine_hit_at');
      assert.ok(res.auditCalls[0].changes.some((c) => c.field === 'HitAt' && c.from === initialHitMs && c.to === refinedHitMs));
      assert.ok(res.auditCalls[0].changes.some((c) => c.field === 'HitAtSource' && c.from === 'candle_1d' && c.to === 'candle_1m'));

      assert.equal(res.ops[0].data.auditLog.length, 2);
      assert.equal(res.ops[0].data.auditLog[0].action, 'auto_hit');
      assert.equal(res.ops[0].data.auditLog[1].action, 'refine_hit_at');

      assert.equal(res.state.mergedForRecap.HitAt, refinedHitMs);
      assert.equal(res.state.mergedForRecap.HitAtSource, 'candle_1m');
    });

    it(`[${label}] mendukung refine pada sinyal Closed BEP (Hit Stoploss + HitReason=BEP)`, () => {
      const res = h.runSyncBlock({
        existing: baseClosedExisting({
          Status: 'Hit Stoploss',
          Tab: 'Stoploss',
          HitReason: 'BEP',
          HitTargetLabel: 'BEP',
          TargetLevel: '2300',
          HitAtSource: 'quote'
        }),
        item: baseClosedItem({
          Status: 'Hit Stoploss',
          Tab: 'Stoploss',
          HitReason: 'BEP',
          HitTargetLabel: '',
          TargetLevel: '2300',
          HitAtSource: 'candle_5m'
        })
      });

      assert.equal(res.state.hitTargetLabelVal, 'BEP');
      assert.equal(res.state.sameCloseState, true);
      assert.equal(res.state.isRefiningHitAt, true);
      assert.equal(res.state.alreadyClosedSame, false);
      assert.deepEqual(Object.keys(res.ops[0].data).sort(), REFINE_PATCH_KEYS);
      assert.equal(res.ops[0].data.HitAtSource, 'candle_5m');
      assert.equal(res.auditCalls[0].action, 'refine_hit_at');
    });

    it(`[${label}] menahan write & auditLog (alreadyClosedSame=true) untuk rank sama, downgrade, quote-vs-candle, dan manual`, () => {
      const blockedCases = [
        {
          name: 'rank sama (candle_1d -> candle_1d)',
          existing: { HitAtSource: 'candle_1d', HitAt: initialHitMs },
          item: { HitAtSource: 'candle_1d', HitAt: refinedHitMs }
        },
        {
          name: 'rank sama (candle_1m -> candle_1m)',
          existing: { HitAtSource: 'candle_1m', HitAt: initialHitMs },
          item: { HitAtSource: 'candle_1m', HitAt: refinedHitMs }
        },
        {
          name: 'downgrade (candle_1m -> candle_5m)',
          existing: { HitAtSource: 'candle_1m', HitAt: initialHitMs },
          item: { HitAtSource: 'candle_5m', HitAt: refinedHitMs }
        },
        {
          name: 'quote tidak menimpa candle_1d historis',
          existing: { HitAtSource: 'candle_1d', HitAt: initialHitMs },
          item: { HitAtSource: 'quote', HitAt: refinedHitMs }
        },
        {
          name: 'manual terkunci terhadap candle_1m',
          existing: { HitAtSource: 'manual', HitAt: initialHitMs },
          item: { HitAtSource: 'candle_1m', HitAt: refinedHitMs }
        },
        {
          name: 'manual tanpa HitAt tetap terkunci',
          existing: { HitAtSource: 'manual', HitAt: null },
          item: { HitAtSource: 'candle_1m', HitAt: refinedHitMs }
        },
        {
          name: 'normalisasi case-insensitive tab & hitReason',
          existing: { Tab: '  archived ', HitReason: 'tp', HitAtSource: 'candle_1m', HitAt: initialHitMs },
          item: { Tab: 'Archived', HitReason: 'TP', HitAtSource: 'candle_1m', HitAt: refinedHitMs }
        }
      ];

      for (const tc of blockedCases) {
        const res = h.runSyncBlock({
          existing: baseClosedExisting(tc.existing),
          item: baseClosedItem(tc.item)
        });
        assert.equal(res.state.sameCloseState, true, tc.name);
        assert.equal(res.state.isRefiningHitAt, false, tc.name);
        assert.equal(res.state.alreadyClosedSame, true, tc.name);
        assert.equal(res.ops.length, 0, tc.name);
        assert.equal(res.auditCalls.length, 0, tc.name);
        assert.equal(res.diffCalls.length, 0, tc.name);
      }
    });

    it(`[${label}] menulis full auto_hit bila HitReason atau TargetLevel berubah meski Status sama`, () => {
      const res = h.runSyncBlock({
        existing: baseClosedExisting({
          Status: 'Hit Stoploss',
          Tab: 'Stoploss',
          HitReason: 'SL',
          TargetLevel: '2200',
          HitAtSource: 'candle_1m'
        }),
        item: baseClosedItem({
          Status: 'Hit Stoploss',
          Tab: 'Stoploss',
          HitReason: 'BEP',
          HitTargetLabel: 'BEP',
          TargetLevel: '2300',
          HitAtSource: 'candle_1m'
        })
      });

      assert.equal(res.state.sameCloseState, false);
      assert.equal(res.state.isRefiningHitAt, false);
      assert.equal(res.state.alreadyClosedSame, false);
      assert.deepEqual(Object.keys(res.ops[0].data).sort(), FULL_PATCH_KEYS);
      assert.equal(res.auditCalls[0].action, 'auto_hit');
    });

    it(`[${label}] mengizinkan pengisian HitAtSource bila existing.HitAt kosong (bukan manual)`, () => {
      const res = h.runSyncBlock({
        existing: baseClosedExisting({ HitAt: null, HitAtSource: 'legacy' }),
        item: baseClosedItem({ HitAt: refinedHitMs, HitAtSource: 'candle_15m' })
      });

      assert.equal(res.state.sameCloseState, true);
      assert.equal(res.state.isRefiningHitAt, true);
      assert.equal(res.state.alreadyClosedSame, false);
      assert.deepEqual(Object.keys(res.ops[0].data).sort(), REFINE_PATCH_KEYS);
      assert.equal(res.auditCalls[0].action, 'refine_hit_at');
      assert.equal(res.ops[0].data.HitAtSource, 'candle_15m');
    });
  }
});

// ==============================================================================
// 3. Pemeriksaan skema HitAtSource & penyambungan recap sesudah sync block
// ==============================================================================

describe('firebase-client.js - skema HitAtSource & reuse mergedForRecap', () => {
  const requiredSnippets = [
    ["daftar field sinyal", "'EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt', 'HitAtSource',"],
    ["daftar field recap", "'StartDate', 'Period', 'HitAt', 'HitAtWIB', 'HitAtSource', 'Analysis', 'updatedAt'"],
    ["normalisasi base", "HitAtSource: isClosedStatus(status) ? toStringOrEmpty(base.HitAtSource).trim() : '',"],
    ["builder recap", 'HitAtSource: hitAtSource,'],
    ["parser dokumen", 'HitAtSource: toStringOrEmpty(d.HitAtSource).trim(),'],
    ["reset reopen", "HitAtSource: '',"],
    ["copy field loop", "for (const key of ['EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt', 'HitAtSource']) {"]
  ];

  for (const { label, h } of harnesses) {
    it(`[${label}] menyertakan HitAtSource di seluruh titik skema, reopen, dan parser`, () => {
      for (const [desc, snippet] of requiredSnippets) {
        assert.ok(h.src.includes(snippet), `[${label}] snippet hilang (${desc}): ${snippet}`);
      }
    });

    it(`[${label}] recap ditulis dari mergedForRecap di dalam blok transaksi`, () => {
      const res = h.runSyncBlock({
        existing: { Ticker: 'ADRO', Status: 'Ongoing', Tab: 'Active', auditLog: [] },
        item: { id: 'sig_adro_1', Status: 'Target Archived', Tab: 'Archived', HitReason: 'TP', HitAt: 1, HitAtSource: 'candle_1d' }
      });
      assert.equal(res.recapOps.length, 1);
      assert.deepEqual(res.recapOps[0], res.state.mergedForRecap);
    });
  }
});
