#!/usr/bin/env python3
"""
patch_hitat_v2.py
Menerapkan patch 2-tahap akurasi HitAt (1m -> 5m -> 15m -> 1d + HitAtSource)
dan 5 perbaikan celah ke arsip terminal-folktrader-v1.5.6.

Contoh penggunaan:
  # 1. Dry-run + tampilkan diff (tidak menulis file output)
  python3 patch_hitat_v2.py --dry-run

  # 2. Dry-run dan simpan diff ke file patch untuk inspeksi
  python3 patch_hitat_v2.py --dry-run > hitat_v2.diff

  # 3. Terapkan patch + cek sintaks JS (jika node tersedia)
  python3 patch_hitat_v2.py --out terminal-folktrader-v1.5.6-hitat-v2.zip --check-syntax
"""

from __future__ import annotations

import argparse
import difflib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional, Tuple


DEFAULT_ZIP_CANDIDATES = [
    "terminal-folktrader-v1.5.6-hitat-v2-github-ready.zip",
    "terminal-folktrader-v1.5.6-chart-patched-v2.zip",
    "terminal-folktrader-v1.5.6-patched-v2.zip",
    "terminal-folktrader-v1.5.6.zip",
]


@dataclass
class PatchStats:
    file_path: str
    applied: int = 0
    skipped: int = 0
    failed: int = 0
    notes: List[str] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)

    @property
    def status(self) -> str:
        if self.failed > 0 and self.applied > 0:
            return "PARTIAL"
        if self.failed > 0:
            return "FAILED"
        if self.applied == 0 and self.skipped > 0:
            return "ALREADY_PATCHED"
        if self.applied > 0:
            return "PATCHED"
        return "UNCHANGED"


def split_eol(raw: bytes) -> Tuple[str, str]:
    text = raw.decode("utf-8", errors="strict")
    eol = "\r\n" if "\r\n" in text else "\n"
    return text.replace("\r\n", "\n"), eol


def apply_exact(
    text: str,
    stats: PatchStats,
    label: str,
    old: str,
    new: str,
    *,
    marker: Optional[str] = None,
    expected_count: int = 1,
) -> str:
    if marker and marker in text:
        stats.skipped += 1
        return text
    if new in text and old not in text:
        stats.skipped += 1
        return text

    count = text.count(old)
    if count != expected_count:
        stats.failed += 1
        stats.errors.append(
            f"[{label}] anchor ditemukan {count}x (harapan: {expected_count}x)"
        )
        return text

    stats.applied += 1
    return text.replace(old, new, expected_count)


def apply_regex(
    text: str,
    stats: PatchStats,
    label: str,
    pattern: str,
    repl,
    *,
    marker: Optional[str] = None,
    flags: int = 0,
    expected_count: int = 1,
) -> str:
    if marker and marker in text:
        stats.skipped += 1
        return text

    regex = re.compile(pattern, flags)
    matches = list(regex.finditer(text))
    if len(matches) != expected_count:
        stats.failed += 1
        stats.errors.append(
            f"[{label}] regex ditemukan {len(matches)}x (harapan: {expected_count}x)"
        )
        return text

    stats.applied += 1
    return regex.sub(repl, text, count=expected_count)


def augment_named_import(
    text: str,
    stats: PatchStats,
    label: str,
    module_tail: str,
    symbols: List[str],
) -> str:
    """Menambahkan named import ke `import { ... } from '...<module_tail>';` tanpa duplikasi."""
    pattern = re.compile(
        rf"(?m)^import\s*\{{([^}}]*)\}}\s*from\s*(['\"][^'\"]*{re.escape(module_tail)}['\"])\s*;",
        re.DOTALL,
    )
    match = pattern.search(text)
    if not match:
        stats.failed += 1
        stats.errors.append(f"[{label}] import dari '*{module_tail}' tidak ditemukan")
        return text

    raw_items = match.group(1)
    module_literal = match.group(2)
    existing_tokens = [s.strip() for s in raw_items.split(",") if s.strip()]
    existing_names = {
        tok.split(" as ")[0].strip() for tok in existing_tokens if tok
    }

    missing = [sym for sym in symbols if sym not in existing_names]
    if not missing:
        stats.skipped += 1
        return text

    is_multiline = "\n" in raw_items
    if is_multiline:
        merged = existing_tokens + missing
        inner = "\n" + ",\n".join(f"  {item}" for item in merged) + "\n"
        replacement = f"import {{{inner}}} from {module_literal};"
    else:
        merged = existing_tokens + missing
        replacement = f"import {{ {', '.join(merged)} }} from {module_literal};"

    stats.applied += 1
    return text[: match.start()] + replacement + text[match.end() :]


# ==============================================================================
# Patch snippets
# ==============================================================================

UTILS_HELPERS_BLOCK = """export const HIT_AT_SOURCE_RANK = {
  unknown: 0,
  legacy: 0,
  candle_1d: 1,
  quote: 2,
  candle_60m: 3,
  candle_1h: 3,
  candle_30m: 4,
  candle_15m: 5,
  candle_5m: 6,
  candle_2m: 7,
  candle_1m: 8,
  manual: 99
};

export function normalizeHitAtSource(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'unknown';
  return Object.prototype.hasOwnProperty.call(HIT_AT_SOURCE_RANK, s) ? s : 'unknown';
}

export function getHitAtSourceRank(raw) {
  return HIT_AT_SOURCE_RANK[normalizeHitAtSource(raw)] ?? 0;
}

export function resolveCandleHitAtSource(interval = '', isDaily = false) {
  if (isDaily) return 'candle_1d';
  const norm = String(interval || '').trim().toLowerCase();
  if (norm === '1m') return 'candle_1m';
  if (norm === '2m') return 'candle_2m';
  if (norm === '5m') return 'candle_5m';
  if (norm === '15m') return 'candle_15m';
  if (norm === '30m') return 'candle_30m';
  if (norm === '60m' || norm === '90m' || norm === '1h') return 'candle_1h';
  if (norm === '1d' || norm === '5d' || norm === '1wk' || norm === '1mo') return 'candle_1d';
  return 'quote';
}

/**
 * True hanya jika (nextSource, nextHitAt) merupakan peningkatan resolusi yang sah.
 * - `manual` dan `candle_1m` tidak pernah ditimpa.
 * - `quote` tidak pernah menimpa `candle_*` agar polling hari ini tidak menimpa tanggal hit historis.
 */
export function isHitAtUpgrade(prevSource, nextSource, prevHitAt = null, nextHitAt = null) {
  const nextMs = Number(nextHitAt);
  if (!Number.isFinite(nextMs) || nextMs <= 0) return false;

  const prevNorm = normalizeHitAtSource(prevSource);
  const nextNorm = normalizeHitAtSource(nextSource);
  const prevRank = HIT_AT_SOURCE_RANK[prevNorm] ?? 0;
  const nextRank = HIT_AT_SOURCE_RANK[nextNorm] ?? 0;

  if (prevRank >= HIT_AT_SOURCE_RANK.manual) return false;
  if (nextNorm === 'manual') return true;

  const prevMs = Number(prevHitAt);
  if (!Number.isFinite(prevMs) || prevMs <= 0) return true;

  if (nextNorm === 'quote' && prevNorm.startsWith('candle_')) return false;
  return nextRank > prevRank;
}

/**
 * Window 1 hari lokal bursa berbasis gmtoffset (bebas timezone browser).
 */
export function getHitDayWindowSec(anchorSec, {
  offsetSec = 7 * 3600,
  effectiveStartSec = 0,
  nowSec = Math.floor(Date.now() / 1000)
} = {}) {
  const safeAnchor = Number.isFinite(anchorSec) && anchorSec > 0 ? Math.floor(anchorSec) : nowSec;
  const ymd = formatDateInOffset(safeAnchor, offsetSec);
  const [y, m, d] = ymd.split('-').map(Number);
  const localMidnightSec = Math.floor(Date.UTC(y, m - 1, d, 0, 0, 0) / 1000) - offsetSec;

  const minStart = Number.isFinite(effectiveStartSec) && effectiveStartSec > 0
    ? Math.max(localMidnightSec, Math.floor(effectiveStartSec) - 300)
    : localMidnightSec;

  const endOfLocalDaySec = localMidnightSec + 86400 + 300;
  const liveCapSec = Math.ceil((nowSec + 60) / 60) * 60;
  const period2 = Math.min(endOfLocalDaySec, liveCapSec);

  return { ymd, period1: Math.max(0, minStart), period2 };
}

/**
 * Helper Tahap 2: mencari candle pertama yang menembus targetLevel yang sudah terkunci
 * (TP / SL / BEP) tanpa mengevaluasi ulang Auto-BEP atau average multi-buy.
 */
export function resolveExactHitAt({
  candles = [],
  status,
  targetLevel,
  isLong = true,
  startSec = null,
  reopenSec = 0,
  isIdx = true,
  isDaily = false,
  offsetSec = 7 * 3600,
  requireBreakOneTickTP = true,
  requireBreakOneTickSL = true,
  source = 'candle_1m',
  fallbackHitAt = null,
  fallbackSource = 'quote'
} = {}) {
  const lvl = Number(targetLevel);
  if (!Array.isArray(candles) || candles.length === 0 || !Number.isFinite(lvl) || lvl <= 0) {
    return { matched: false, hitAt: fallbackHitAt, hitAtSource: fallbackSource };
  }

  const isTP = status === 'Target Archived';
  const isSL = status === 'Hit Stoploss';
  if (!isTP && !isSL) {
    return { matched: false, hitAt: fallbackHitAt, hitAtSource: fallbackSource };
  }

  const startBound = Number.isFinite(startSec) && startSec > 0 ? Math.floor(startSec) : 0;
  const reopenBound = Number.isFinite(reopenSec) && reopenSec > 0 ? Math.ceil(reopenSec) : 0;
  const effectiveStartSec = Math.max(startBound, reopenBound);

  const sorted = [...candles]
    .filter((c) => Number.isFinite(c?.ts) && Number.isFinite(c?.high) && Number.isFinite(c?.low))
    .sort((a, b) => a.ts - b.ts);

  for (const c of sorted) {
    if (!isDaily && effectiveStartSec > 0 && c.ts < effectiveStartSec) continue;
    if (isDaily && effectiveStartSec > 0) {
      const cDate = formatDateInOffset(c.ts, offsetSec);
      const startDate = formatDateInOffset(effectiveStartSec, offsetSec);
      if (cDate < startDate) continue;
    }

    const breached = isTP
      ? isPriceBreakingTP(isLong ? c.high : c.low, lvl, isLong, requireBreakOneTickTP, isIdx)
      : isPriceBreakingSL(isLong ? c.low : c.high, lvl, isLong, requireBreakOneTickSL, isIdx);

    if (breached) {
      let hitMs = Math.floor(c.ts) * 1000;
      if (isDaily && effectiveStartSec > 0) {
        const cDate = formatDateInOffset(c.ts, offsetSec);
        if (cDate === formatDateInOffset(effectiveStartSec, offsetSec)) {
          hitMs = Math.max(hitMs, effectiveStartSec * 1000);
        }
      }
      return { matched: true, hitAt: hitMs, hitAtSource: source };
    }
  }

  return { matched: false, hitAt: fallbackHitAt, hitAtSource: fallbackSource };
}

"""

API_FETCH_REFINED_BLOCK = """
/**
 * Konfirmasi Tahap 2 presisi HitAt: mencoba interval 1m -> 5m -> 15m pada 1 hari kejadian hit.
 * Tidak mengevaluasi ulang Auto-BEP / multi-buy; hanya mencocokkan targetLevel yang sudah terkunci.
 */
export async function fetchRefinedHitAt({
  symbol,
  status,
  targetLevel,
  isLong = true,
  startSec = null,
  reopenSec = 0,
  isIdx = true,
  offsetSec = null,
  requireBreakOneTickTP = true,
  requireBreakOneTickSL = true,
  currentHitAt = null,
  currentHitAtSource = 'quote',
  nowSec = Math.floor(Date.now() / 1000)
} = {}) {
  if (!isYahooProxyConfigured() || !symbol || !Number.isFinite(targetLevel) || targetLevel <= 0) {
    return { upgraded: false, pendingCandle: false, exhausted: true, hitAt: currentHitAt, hitAtSource: currentHitAtSource };
  }

  const curRank = getHitAtSourceRank(currentHitAtSource);
  if (curRank >= HIT_AT_SOURCE_RANK.candle_1m) {
    return { upgraded: false, pendingCandle: false, exhausted: true, hitAt: currentHitAt, hitAtSource: currentHitAtSource };
  }

  const effectiveOffsetSec = Number.isFinite(offsetSec) ? offsetSec : (isIdx ? 7 * 3600 : 0);
  const effectiveStartSec = Math.max(
    Number.isFinite(startSec) && startSec > 0 ? Math.floor(startSec) : 0,
    Number.isFinite(reopenSec) && reopenSec > 0 ? Math.floor(reopenSec) : 0
  );
  const anchorSec = Number.isFinite(currentHitAt) && currentHitAt > 0
    ? Math.floor(currentHitAt / 1000)
    : nowSec;
  const ageDays = Math.max(0, (nowSec - anchorSec) / 86400);

  const { period1, period2 } = getHitDayWindowSec(anchorSec, {
    offsetSec: effectiveOffsetSec,
    effectiveStartSec,
    nowSec
  });
  if (!(period2 > period1)) {
    return { upgraded: false, pendingCandle: false, exhausted: true, hitAt: currentHitAt, hitAtSource: currentHitAtSource };
  }

  const tiers = [];
  if (ageDays <= 7 && curRank < HIT_AT_SOURCE_RANK.candle_1m) tiers.push({ interval: '1m', source: 'candle_1m' });
  if (ageDays <= 59 && curRank < HIT_AT_SOURCE_RANK.candle_5m) tiers.push({ interval: '5m', source: 'candle_5m' });
  if (ageDays <= 59 && curRank < HIT_AT_SOURCE_RANK.candle_15m) tiers.push({ interval: '15m', source: 'candle_15m' });

  if (tiers.length === 0) {
    return { upgraded: false, pendingCandle: false, exhausted: true, hitAt: currentHitAt, hitAtSource: currentHitAtSource };
  }

  let sawNetworkError = false;
  let sawEmptyOrNoBreach = false;
  let bestCandidate = null;

  for (const tier of tiers) {
    try {
      const res = await fetchYahooChart(symbol, {
        interval: tier.interval,
        period1,
        period2
      });
      const candles = Array.isArray(res?.rawCandles) ? res.rawCandles : [];
      const resolved = resolveExactHitAt({
        candles,
        status,
        targetLevel,
        isLong,
        startSec,
        reopenSec,
        isIdx,
        isDaily: false,
        offsetSec: effectiveOffsetSec,
        requireBreakOneTickTP,
        requireBreakOneTickSL,
        source: tier.source,
        fallbackHitAt: currentHitAt,
        fallbackSource: currentHitAtSource
      });

      if (resolved.matched) {
        bestCandidate = resolved;
        break;
      }
      sawEmptyOrNoBreach = true;
    } catch {
      sawNetworkError = true;
    }
  }

  if (bestCandidate && isHitAtUpgrade(currentHitAtSource, bestCandidate.hitAtSource, currentHitAt, bestCandidate.hitAt)) {
    return {
      upgraded: true,
      pendingCandle: false,
      exhausted: bestCandidate.hitAtSource === 'candle_1m' || ageDays > 7,
      hitAt: bestCandidate.hitAt,
      hitAtSource: bestCandidate.hitAtSource
    };
  }

  const isRecentToday = ageDays < 1;
  return {
    upgraded: false,
    pendingCandle: sawEmptyOrNoBreach && isRecentToday,
    exhausted: !sawNetworkError && !isRecentToday && ageDays > 7,
    hitAt: currentHitAt,
    hitAtSource: currentHitAtSource
  };
}
"""

APP_REFINE_TEMPLATE = """const hitAtRefineInFlight = new Set();
const HIT_AT_MAX_ATTEMPTS = 5;
const HIT_AT_MAX_CONCURRENT = 3;
const HIT_AT_MAX_PER_CYCLE = 10;

function persistArchivedMapSafe() {
  writeJSON(STORAGE_KEYS.archivedState, state.archivedMap);
}

function shouldTryRefineHitAt(rec, item, nowMs = Date.now()) {
  if (!item || item.StatusLocked === true) return false;
  const reason = String(rec?.hitReason || item?.HitReason || '').trim().toUpperCase();
  if (reason === 'MANUAL') return false;

  const status = rec?.status;
  if (status !== 'Target Archived' && status !== 'Hit Stoploss') return false;
  if (rec?.hitAtExhausted === true) return false;

  const src = rec?.hitAtSource || 'legacy';
  const rank = getHitAtSourceRank(src);
  if (rank >= HIT_AT_SOURCE_RANK.candle_1m) return false;

  const attempts = Number(rec?.hitAtRefineAttempts || 0);
  if (attempts >= HIT_AT_MAX_ATTEMPTS) return false;

  const lastTried = Number(rec?.hitAtLastTriedAt || 0);
  const hitAtMs = Number(rec?.hitAt || item?.HitAt || 0);
  const ageDays = hitAtMs > 0 ? Math.max(0, (nowMs - hitAtMs) / 86400000) : 0;

  if (ageDays > 59) return false;

  const cooldownMs = ageDays < 1 ? 90 * 1000 : 30 * 60 * 1000;
  if (lastTried > 0 && nowMs - lastTried < cooldownMs) return false;
  return true;
}

async function refineClosedHitTimes() {
  if (state.demoMode || (typeof isYahooProxyConfigured === 'function' && !isYahooProxyConfigured())) return;

  const nowMs = Date.now();
  const candidates = [];

  for (const item of state.signals) {
    if (candidates.length >= HIT_AT_MAX_PER_CYCLE) break;
    const key = getSignalKey(item);
    const symbol = resolveYahooSymbol(item, CONFIG.DEFAULT_SUFFIX);
    if (!key || !symbol || hitAtRefineInFlight.has(key)) continue;

    const quote = state.quotes[symbol] || null;
    const storedArch = state.archivedMap[key] || null;
    const archCompat = storedArch && isArchivedRecordCompatible(storedArch, item) ? storedArch : null;
    const evalInfo = evaluateTargetStatus(item, quote, archCompat, CONFIG, state.buyHitsMap[key] || null);

    if (evalInfo.status !== 'Target Archived' && evalInfo.status !== 'Hit Stoploss') continue;

    const snapshot = archCompat || {
      status: evalInfo.status,
      hitPrice: evalInfo.hitPrice,
      hitAt: evalInfo.hitAt || item?.HitAt || null,
      hitAtSource: evalInfo.hitAtSource || item?.HitAtSource || 'legacy',
      hitReason: evalInfo.hitReason || (evalInfo.status === 'Hit Stoploss' ? 'SL' : 'TP'),
      targetLevel: Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : undefined,
      hitTargetLabel: evalInfo.hitTargetLabel || undefined,
      effectiveAvg: Number.isFinite(evalInfo.effectiveAvg) ? evalInfo.effectiveAvg : null,
      hitBuys: evalInfo.hasMultiBuy ? evalInfo.hitBuys : [],
      hitAtRefineAttempts: 0,
      hitAtLastTriedAt: 0,
      hitAtExhausted: false
    };

    if (!shouldTryRefineHitAt(snapshot, item, nowMs)) continue;

    const entryNum = parsePrice(item?.Entry);
    const tpNum = parsePrice(item?.TP);
    const slNum = parsePrice(item?.SL);
    const lockedTarget = Number.isFinite(snapshot.targetLevel)
      ? snapshot.targetLevel
      : (evalInfo.status === 'Target Archived' ? (evalInfo.finalTarget?.price ?? tpNum) : slNum);
    if (!Number.isFinite(lockedTarget) || lockedTarget <= 0) continue;

    const evalStartInfo = getSignalEvalStartInfo(item, quote, CONFIG);
    candidates.push({
      key,
      item,
      symbol,
      quote,
      evalInfo,
      snapshot,
      entryNum,
      tpNum,
      slNum,
      lockedTarget,
      evalStartInfo
    });
  }

  if (candidates.length === 0) return;

  let anyUpgraded = false;
  let anyMetaChanged = false;
  const syncQueue = [];

  for (let i = 0; i < candidates.length; i += HIT_AT_MAX_CONCURRENT) {
    const batch = candidates.slice(i, i + HIT_AT_MAX_CONCURRENT);
    await Promise.allSettled(
      batch.map(async (c) => {
        hitAtRefineInFlight.add(c.key);
        try {
          const result = await fetchRefinedHitAt({
            symbol: c.symbol,
            status: c.snapshot.status,
            targetLevel: c.lockedTarget,
            isLong: c.evalInfo.isLong !== false,
            startSec: c.evalStartInfo.startSec,
            reopenSec: Number(c.item?.reopenedAt) > 0 ? Math.ceil(c.item.reopenedAt / 1000) : 0,
            isIdx: c.evalStartInfo.isIdx,
            offsetSec: Number.isFinite(c.quote?.gmtoffset) ? c.quote.gmtoffset : (c.evalStartInfo.isIdx ? 7 * 3600 : 0),
            requireBreakOneTickTP: CONFIG.TP_REQUIRE_BREAK_ONE_TICK !== false,
            requireBreakOneTickSL: CONFIG.SL_REQUIRE_BREAK_ONE_TICK !== false,
            currentHitAt: c.snapshot.hitAt,
            currentHitAtSource: c.snapshot.hitAtSource
          });

          const liveItem = state.signals.find((x) => getSignalKey(x) === c.key);
          if (!liveItem || liveItem.StatusLocked === true) return;

          const latestArch = state.archivedMap[c.key] || null;
          if (latestArch && !isArchivedRecordCompatible(latestArch, liveItem)) return;
          if (String(latestArch?.hitAtSource || '').toLowerCase() === 'manual') return;

          const prevSource = latestArch?.hitAtSource || c.snapshot.hitAtSource || 'legacy';
          const prevHitAt = latestArch?.hitAt ?? c.snapshot.hitAt;
          const prevAttempts = Number(latestArch?.hitAtRefineAttempts ?? c.snapshot.hitAtRefineAttempts ?? 0);

          // Sengaja tidak memaksa key buy2Level/buy3Level/tp2Level/tp3Level saat latestArch null
          // agar isArchivedRecordCompatible (berbasis hasOwn) tidak gagal karena perbedaan nama kolom.
          const baseRec = latestArch || {
            status: c.snapshot.status,
            hitPrice: c.snapshot.hitPrice,
            hitAt: prevHitAt,
            hitReason: c.snapshot.hitReason,
            targetLevel: c.lockedTarget,
            hitTargetLabel: c.snapshot.hitTargetLabel,
            entryLevel: Number.isFinite(c.entryNum) ? c.entryNum : null,
            hitBuys: c.snapshot.hitBuys || [],
            effectiveAvg: c.snapshot.effectiveAvg,
            tpLevel: Number.isFinite(c.tpNum) ? c.tpNum : null,
            slLevel: Number.isFinite(c.slNum) ? c.slNum : null,
            startDate: normalizeStartDateKey(liveItem?.StartDate),
            symbol: c.symbol
          };

          if (result.upgraded && isHitAtUpgrade(prevSource, result.hitAtSource, prevHitAt, result.hitAt)) {
            state.archivedMap[c.key] = {
              ...baseRec,
              hitAt: result.hitAt,
              hitAtSource: result.hitAtSource,
              hitAtRefineAttempts: prevAttempts + 1,
              hitAtLastTriedAt: Date.now(),
              hitAtExhausted: result.exhausted === true || result.hitAtSource === 'candle_1m'
            };
            anyUpgraded = true;
            anyMetaChanged = true;

            const updatedEval = {
              ...c.evalInfo,
              hitAt: result.hitAt,
              hitAtSource: result.hitAtSource
            };
            syncQueue.push({ key: c.key, item: liveItem, evalInfo: updatedEval });
          } else {
            state.archivedMap[c.key] = {
              ...baseRec,
              hitAtSource: prevSource,
              hitAtRefineAttempts: prevAttempts + (result.pendingCandle ? 0 : 1),
              hitAtLastTriedAt: Date.now(),
              hitAtExhausted: result.exhausted === true
            };
            anyMetaChanged = true;
          }
        } finally {
          hitAtRefineInFlight.delete(c.key);
        }
      })
    );
  }

  if (anyMetaChanged) persistArchivedMapSafe();
  if (anyUpgraded) {
    renderIdeas();
    __PAYLOAD_SYNC_BLOCK__
  }
}

"""

FB_HELPERS_BLOCK = """const HIT_AT_RANK = {
  unknown: 0,
  legacy: 0,
  candle_1d: 1,
  quote: 2,
  candle_60m: 3,
  candle_1h: 3,
  candle_30m: 4,
  candle_15m: 5,
  candle_5m: 6,
  candle_2m: 7,
  candle_1m: 8,
  manual: 99
};

function canRefineHitAt(prevSrc, nextSrc, prevMs, nextMs) {
  if (!Number.isFinite(nextMs) || nextMs <= 0) return false;
  const p = String(prevSrc || '').trim().toLowerCase() || 'unknown';
  const n = String(nextSrc || '').trim().toLowerCase() || 'unknown';
  const pRank = HIT_AT_RANK[p] ?? 0;
  const nRank = HIT_AT_RANK[n] ?? 0;
  if (pRank >= HIT_AT_RANK.manual) return false;
  if (!Number.isFinite(prevMs) || prevMs <= 0) return true;
  if (n === 'quote' && p.startsWith('candle_')) return false;
  return nRank > pRank;
}

"""


# ==============================================================================
# Per-file patchers
# ==============================================================================

def patch_utils_js(text: str, rel_path: str) -> Tuple[str, PatchStats]:
    s = PatchStats(rel_path)

    s_marker = "export const HIT_AT_SOURCE_RANK ="
    text = apply_exact(
        text, s, "utils:helpers+resolveExactHitAt",
        "export function evaluateTargetStatus(item, quote, archivedRecord, config = {}, buyHitsRecord = null) {",
        UTILS_HELPERS_BLOCK + "export function evaluateTargetStatus(item, quote, archivedRecord, config = {}, buyHitsRecord = null) {",
        marker=s_marker,
    )

    text = apply_exact(
        text, s, "utils:StatusLocked:vars",
        "    const lockedDocHitAt = Number.isFinite(Number(item?.HitAt)) && Number(item.HitAt) > 0 ? Number(item.HitAt) : null;",
        "    const lockedDocHitAt = Number.isFinite(Number(item?.HitAt)) && Number(item.HitAt) > 0 ? Number(item.HitAt) : null;\n"
        "    const lockedDocHitAtSource = String(item?.HitAtSource || '').trim() || (lockedDocHitAt ? 'manual' : null);",
        marker="const lockedDocHitAtSource =",
    )

    text = apply_exact(
        text, s, "utils:StatusLocked:return",
        "      hitAt: isLockedBep ? lockedDocHitAt : null,",
        "      hitAt: (lockedStatus === 'Target Archived' || lockedStatus === 'Hit Stoploss') ? lockedDocHitAt : null,\n"
        "      hitAtSource: (lockedStatus === 'Target Archived' || lockedStatus === 'Hit Stoploss') ? lockedDocHitAtSource : null,",
        marker="hitAtSource: (lockedStatus === 'Target Archived'",
    )

    text = apply_exact(
        text, s, "utils:compatibleArchived:TP",
        "        hitPrice: archivedRecord.hitPrice,\n"
        "        hitAt: archivedRecord.hitAt,\n"
        "        hitReason: archivedRecord.hitReason || 'TP',",
        "        hitPrice: archivedRecord.hitPrice,\n"
        "        hitAt: archivedRecord.hitAt,\n"
        "        hitAtSource: archivedRecord.hitAtSource || (String(archivedRecord.hitReason || '').toLowerCase() === 'manual' ? 'manual' : 'legacy'),\n"
        "        hitReason: archivedRecord.hitReason || 'TP',",
    )

    text = apply_exact(
        text, s, "utils:compatibleArchived:SL",
        "        hitPrice: archivedRecord.hitPrice,\n"
        "        hitAt: archivedRecord.hitAt,\n"
        "        hitReason: isRecBep ? 'BEP' : (archivedRecord.hitReason || 'SL'),",
        "        hitPrice: archivedRecord.hitPrice,\n"
        "        hitAt: archivedRecord.hitAt,\n"
        "        hitAtSource: archivedRecord.hitAtSource || (String(archivedRecord.hitReason || '').toLowerCase() === 'manual' ? 'manual' : 'legacy'),\n"
        "        hitReason: isRecBep ? 'BEP' : (archivedRecord.hitReason || 'SL'),",
    )

    text = apply_exact(
        text, s, "utils:buildManualResult:TP",
        "    if (manualLower.includes('archived') || manualLower.includes('achieved')) {\n"
        "      return {\n"
        "        status: 'Target Archived',\n"
        "        tab: targetArchivedTab,\n"
        "        isArchived: true,\n"
        "        isStoploss: false,\n"
        "        justArchived: false,\n"
        "        justHitSL: false,\n"
        "        hitPrice: Number.isFinite(fallbackPrice) ? fallbackPrice : null,\n"
        "        hitAt: null,\n"
        "        hitReason: 'Manual',",
        "    if (manualLower.includes('archived') || manualLower.includes('achieved')) {\n"
        "      const docHitAt = Number.isFinite(Number(item?.HitAt)) && Number(item.HitAt) > 0 ? Number(item.HitAt) : null;\n"
        "      const docHitAtSource = String(item?.HitAtSource || '').trim() || (docHitAt ? 'manual' : null);\n"
        "      return {\n"
        "        status: 'Target Archived',\n"
        "        tab: targetArchivedTab,\n"
        "        isArchived: true,\n"
        "        isStoploss: false,\n"
        "        justArchived: false,\n"
        "        justHitSL: false,\n"
        "        hitPrice: Number.isFinite(fallbackPrice) ? fallbackPrice : null,\n"
        "        hitAt: docHitAt,\n"
        "        hitAtSource: docHitAtSource,\n"
        "        hitReason: item?.HitReason || 'Manual',",
        marker="hitAtSource: docHitAtSource,",
    )

    text = apply_exact(
        text, s, "utils:buildManualResult:SL",
        "        hitAt: docHitAt,\n"
        "        hitReason: isDocBep ? 'BEP' : (item?.HitReason || 'Manual'),",
        "        hitAt: docHitAt,\n"
        "        hitAtSource: String(item?.HitAtSource || '').trim() || (docHitAt ? 'manual' : null),\n"
        "        hitReason: isDocBep ? 'BEP' : (item?.HitReason || 'Manual'),",
    )

    text = apply_exact(
        text, s, "utils:defaultReturn:noPrice",
        "\n      hitPrice: null,\n      hitAt: null,\n      hitReason: null,",
        "\n      hitPrice: null,\n      hitAt: null,\n      hitAtSource: null,\n      hitReason: null,",
    )

    text = apply_exact(
        text, s, "utils:hitTPResult:sig",
        "  const hitTPResult = (hitPrice, hitAt) => ({\n"
        "    status: 'Target Archived',\n"
        "    tab: targetArchivedTab,\n"
        "    isArchived: true,\n"
        "    isStoploss: false,\n"
        "    justArchived: true,\n"
        "    justHitSL: false,\n"
        "    hitPrice,\n"
        "    hitAt,\n"
        "    hitReason: 'TP',",
        "  const hitTPResult = (hitPrice, hitAt, hitAtSource = 'quote') => ({\n"
        "    status: 'Target Archived',\n"
        "    tab: targetArchivedTab,\n"
        "    isArchived: true,\n"
        "    isStoploss: false,\n"
        "    justArchived: true,\n"
        "    justHitSL: false,\n"
        "    hitPrice,\n"
        "    hitAt,\n"
        "    hitAtSource,\n"
        "    hitReason: 'TP',",
        marker="const hitTPResult = (hitPrice, hitAt, hitAtSource = 'quote')",
    )

    text = apply_exact(
        text, s, "utils:hitSLResult:sig",
        "  const hitSLResult = (hitPrice, hitAt, { isBep = false, bepLevel = slNum } = {}) => {\n"
        "    const targetLevel = isBep && Number.isFinite(bepLevel) && bepLevel > 0 ? bepLevel : slNum;\n"
        "    return {\n"
        "      status: 'Hit Stoploss',\n"
        "      tab: targetSLTab,\n"
        "      isArchived: false,\n"
        "      isStoploss: true,\n"
        "      justArchived: false,\n"
        "      justHitSL: true,\n"
        "      hitPrice,\n"
        "      hitAt,\n"
        "      hitReason: isBep ? 'BEP' : 'SL',",
        "  const hitSLResult = (hitPrice, hitAt, { isBep = false, bepLevel = slNum, hitAtSource = 'quote' } = {}) => {\n"
        "    const targetLevel = isBep && Number.isFinite(bepLevel) && bepLevel > 0 ? bepLevel : slNum;\n"
        "    return {\n"
        "      status: 'Hit Stoploss',\n"
        "      tab: targetSLTab,\n"
        "      isArchived: false,\n"
        "      isStoploss: true,\n"
        "      justArchived: false,\n"
        "      justHitSL: true,\n"
        "      hitPrice,\n"
        "      hitAt,\n"
        "      hitAtSource,\n"
        "      hitReason: isBep ? 'BEP' : 'SL',",
        marker="hitAtSource = 'quote' } = {})",
    )

    text = apply_exact(
        text, s, "utils:candleClampHelper",
        "  if (startSec && rawCandles.length > 0) {\n"
        "    for (const c of rawCandles) {\n"
        "      if (!candleMatchesStart(c)) continue;",
        "  const candleHitAtSource = resolveCandleHitAtSource(quote?.rawCandlesInterval, rawCandlesIsDaily);\n"
        "  const getCandleExitHitAtMs = (candle) => {\n"
        "    let ms = candle.ts * 1000;\n"
        "    if (rawCandlesIsDaily) {\n"
        "      const cDate = formatDateInOffset(candle.ts, offsetSec);\n"
        "      if (\n"
        "        evalStartInfo.isDailyEligible &&\n"
        "        evalStartInfo.dateYmd &&\n"
        "        evalStartInfo.startSec &&\n"
        "        cDate === evalStartInfo.dateYmd\n"
        "      ) {\n"
        "        ms = Math.max(ms, evalStartInfo.startSec * 1000);\n"
        "      }\n"
        "      if (reopenSec > 0 && cDate === formatDateInOffset(reopenSec, offsetSec)) {\n"
        "        ms = Math.max(ms, reopenSec * 1000);\n"
        "      }\n"
        "    }\n"
        "    return ms;\n"
        "  };\n\n"
        "  if (startSec && rawCandles.length > 0) {\n"
        "    for (const c of rawCandles) {\n"
        "      if (!candleMatchesStart(c)) continue;",
        marker="const getCandleExitHitAtMs =",
    )

    text = apply_exact(
        text, s, "utils:candle:hitSLResult(2x)",
        "return hitSLResult(isLong ? c.low : c.high, c.ts * 1000, { isBep: useBepThisCandle, bepLevel: effectiveSlThisCandle });",
        "return hitSLResult(isLong ? c.low : c.high, getCandleExitHitAtMs(c), { isBep: useBepThisCandle, bepLevel: effectiveSlThisCandle, hitAtSource: candleHitAtSource });",
        marker="getCandleExitHitAtMs(c), { isBep: useBepThisCandle",
        expected_count=2,
    )

    text = apply_exact(
        text, s, "utils:candle:hitTPResult(2x)",
        "return hitTPResult(isLong ? c.high : c.low, c.ts * 1000);",
        "return hitTPResult(isLong ? c.high : c.low, getCandleExitHitAtMs(c), candleHitAtSource);",
        marker="hitTPResult(isLong ? c.high : c.low, getCandleExitHitAtMs(c), candleHitAtSource);",
        expected_count=2,
    )

    text = apply_exact(
        text, s, "utils:live:hitSLResult(3x)",
        "return hitSLResult(slHitPrice, liveTimestamp, { isBep: useBepLive, bepLevel: effectiveSlLive });",
        "return hitSLResult(slHitPrice, liveTimestamp, { isBep: useBepLive, bepLevel: effectiveSlLive, hitAtSource: 'quote' });",
        marker="bepLevel: effectiveSlLive, hitAtSource: 'quote'",
        expected_count=3,
    )

    text = apply_exact(
        text, s, "utils:live:hitTPResult(2x)",
        "return hitTPResult(tpHitPrice, liveTimestamp);",
        "return hitTPResult(tpHitPrice, liveTimestamp, 'quote');",
        marker="hitTPResult(tpHitPrice, liveTimestamp, 'quote');",
        expected_count=2,
    )

    text = apply_exact(
        text, s, "utils:defaultReturn:active",
        "\n    hitPrice: null,\n    hitAt: null,\n    hitReason: null,",
        "\n    hitPrice: null,\n    hitAt: null,\n    hitAtSource: null,\n    hitReason: null,",
    )

    return text, s


def patch_api_js(text: str, rel_path: str) -> Tuple[str, PatchStats]:
    s = PatchStats(rel_path)

    text = augment_named_import(
        text, s, "api:imports",
        "utils.js",
        [
            "HIT_AT_SOURCE_RANK",
            "getHitAtSourceRank",
            "isHitAtUpgrade",
            "getHitDayWindowSec",
            "resolveExactHitAt",
        ],
    )

    text = apply_exact(
        text, s, "api:fetchRefinedHitAt",
        "  const data = await fetchYahooChart(symbol, { range: '1d', interval: '5m' });\n"
        "  return data.quote;\n"
        "}",
        "  const data = await fetchYahooChart(symbol, { range: '1d', interval: '5m' });\n"
        "  return data.quote;\n"
        "}\n" + API_FETCH_REFINED_BLOCK,
        marker="export async function fetchRefinedHitAt(",
    )

    return text, s


def detect_payload_builder_name(text: str) -> Optional[str]:
    idx = text.find("HitAt: hitAt,")
    if idx == -1:
        return None
    prefix = text[:idx]
    matches = list(re.finditer(r"(?m)^(?:export\s+)?function\s+([A-Za-z0-9_$]+)\s*\(", prefix))
    return matches[-1].group(1) if matches else None


def detect_sync_functions(text: str) -> List[str]:
    found = set()
    for m in re.finditer(r"\b(sync[A-Za-z0-9_$]*(?:Hit|Closed|Recap|Firestore|Sheet)[A-Za-z0-9_$]*)\s*\(", text):
        found.add(m.group(1))
    return sorted(found)


def patch_app_js(text: str, rel_path: str) -> Tuple[str, PatchStats]:
    s = PatchStats(rel_path)

    text = augment_named_import(
        text, s, "app:imports:utils",
        "utils.js",
        ["isHitAtUpgrade", "getHitAtSourceRank", "HIT_AT_SOURCE_RANK", "normalizeStartDateKey"],
    )

    text = augment_named_import(
        text, s, "app:imports:api",
        "api.js",
        ["fetchRefinedHitAt", "isYahooProxyConfigured"],
    )

    text = apply_exact(
        text, s, "app:formatSavedTime:WIB",
        "function formatSavedTime(timestamp) {\n"
        "  if (!Number.isFinite(timestamp)) return '-';\n"
        "  return new Date(timestamp).toLocaleString('id-ID', {\n"
        "    day: '2-digit',\n"
        "    month: 'short',\n"
        "    hour: '2-digit',\n"
        "    minute: '2-digit'\n"
        "  });\n"
        "}",
        "function formatSavedTime(timestamp, { appendWib = true } = {}) {\n"
        "  if (!Number.isFinite(timestamp)) return '-';\n"
        "  const formatted = new Date(timestamp).toLocaleString('id-ID', {\n"
        "    timeZone: 'Asia/Jakarta',\n"
        "    day: '2-digit',\n"
        "    month: 'short',\n"
        "    hour: '2-digit',\n"
        "    minute: '2-digit',\n"
        "    hour12: false\n"
        "  });\n"
        "  return appendWib ? `${formatted} WIB` : formatted;\n"
        "}",
        marker="function formatSavedTime(timestamp, { appendWib = true } = {}) {",
    )

    builder_name = detect_payload_builder_name(text)
    sync_fns = detect_sync_functions(text)
    if builder_name:
        s.notes.append(f"Payload builder terdeteksi: `{builder_name}()`")
    else:
        s.notes.append("PERHATIAN: nama payload builder tidak terdeteksi otomatis; cek blok sync di `refineClosedHitTimes()`.")
    if sync_fns:
        s.notes.append(f"Fungsi sync terdeteksi: {', '.join(f'`{fn}()`' for fn in sync_fns)}")

    text = apply_exact(
        text, s, "app:payload:hitAtSourceVar",
        "  const hitAt = Number.isFinite(evalInfo.hitAt) && evalInfo.hitAt > 0\n"
        "    ? evalInfo.hitAt\n"
        "    : (isTP || evalInfo.status === 'Hit Stoploss' ? Date.now() : '');",
        "  const hitAt = Number.isFinite(evalInfo.hitAt) && evalInfo.hitAt > 0\n"
        "    ? evalInfo.hitAt\n"
        "    : (isTP || evalInfo.status === 'Hit Stoploss' ? Date.now() : '');\n"
        "  const hitAtSource = evalInfo.hitAtSource || (Number.isFinite(evalInfo.hitAt) && evalInfo.hitAt > 0 ? 'quote' : 'unknown');",
        marker="const hitAtSource = evalInfo.hitAtSource",
    )

    text = apply_exact(
        text, s, "app:payload:HitAtSource",
        "    HitAt: hitAt,\n"
        "    HitReason: isBep ? 'BEP' : (evalInfo.hitReason || (isTP ? 'TP' : 'SL')),",
        "    HitAt: hitAt,\n"
        "    HitAtSource: hitAtSource,\n"
        "    HitReason: isBep ? 'BEP' : (evalInfo.hitReason || (isTP ? 'TP' : 'SL')),",
        marker="HitAtSource: hitAtSource,",
    )

    text = apply_exact(
        text, s, "app:buildRecapSyncSignature",
        "function buildRecapSyncSignature(item, hitPayload) {\n"
        "  return [\n"
        "    hitPayload.Status,\n"
        "    hitPayload.HitReason,\n"
        "    hitPayload.TargetLevel,\n"
        "    hitPayload.EffectiveAvg,\n"
        "    hitPayload.HitPrice,\n"
        "    item?.Period || ''\n"
        "  ].join('|');\n"
        "}",
        "function buildRecapSyncSignature(item, hitPayload) {\n"
        "  return [\n"
        "    hitPayload.Status,\n"
        "    hitPayload.HitReason,\n"
        "    hitPayload.TargetLevel,\n"
        "    hitPayload.EffectiveAvg,\n"
        "    hitPayload.HitPrice,\n"
        "    hitPayload.HitAt || '',\n"
        "    hitPayload.HitAtSource || '',\n"
        "    item?.Period || ''\n"
        "  ].join('|');\n"
        "}",
        marker="hitPayload.HitAtSource || '',",
    )

    text = apply_exact(
        text, s, "app:evaluateAndPersistAll:justArchived",
        "    if (evalInfo.justArchived) {\n"
        "      const sameSaved =\n"
        "        existing &&\n"
        "        existing.status === 'Target Archived' &&\n"
        "        isArchivedRecordCompatible(existing, item);\n"
        "      if (!sameSaved) {\n"
        "        state.archivedMap[key] = {\n"
        "          status: 'Target Archived',\n"
        "          hitPrice: evalInfo.hitPrice,\n"
        "          hitAt: evalInfo.hitAt || Date.now(),\n"
        "          hitReason: 'TP',",
        "    if (evalInfo.justArchived) {\n"
        "      const nextHitAtSource = evalInfo.hitAtSource || (Number.isFinite(evalInfo.hitAt) && evalInfo.hitAt > 0 ? 'quote' : 'unknown');\n"
        "      const canUpgradeHitAt = isHitAtUpgrade(existing?.hitAtSource, nextHitAtSource, existing?.hitAt, evalInfo.hitAt);\n"
        "      const sameSaved =\n"
        "        existing &&\n"
        "        existing.status === 'Target Archived' &&\n"
        "        isArchivedRecordCompatible(existing, item) &&\n"
        "        !canUpgradeHitAt;\n"
        "      if (!sameSaved) {\n"
        "        state.archivedMap[key] = {\n"
        "          status: 'Target Archived',\n"
        "          hitPrice: evalInfo.hitPrice,\n"
        "          hitAt: evalInfo.hitAt || Date.now(),\n"
        "          hitAtSource: nextHitAtSource,\n"
        "          hitAtRefineAttempts: 0,\n"
        "          hitAtLastTriedAt: 0,\n"
        "          hitAtExhausted: nextHitAtSource === 'candle_1m' || nextHitAtSource === 'manual',\n"
        "          hitReason: 'TP',",
    )

    text = apply_exact(
        text, s, "app:evaluateAndPersistAll:justHitSL",
        "    } else if (evalInfo.justHitSL) {\n"
        "      const sameSaved =\n"
        "        existing &&\n"
        "        (existing.status === 'Hit Stoploss' || existing.status === 'Stop Loss') &&\n"
        "        isArchivedRecordCompatible(existing, item);\n"
        "      if (!sameSaved) {\n"
        "        const isBepHit =\n"
        "          evalInfo.isClosedBep === true ||\n"
        "          String(evalInfo.hitReason || '').trim().toUpperCase() === 'BEP';\n"
        "        state.archivedMap[key] = {\n"
        "          status: 'Hit Stoploss',\n"
        "          hitPrice: evalInfo.hitPrice,\n"
        "          hitAt: evalInfo.hitAt || Date.now(),\n"
        "          hitReason: isBepHit ? 'BEP' : (evalInfo.hitReason || 'SL'),",
        "    } else if (evalInfo.justHitSL) {\n"
        "      const nextHitAtSource = evalInfo.hitAtSource || (Number.isFinite(evalInfo.hitAt) && evalInfo.hitAt > 0 ? 'quote' : 'unknown');\n"
        "      const canUpgradeHitAt = isHitAtUpgrade(existing?.hitAtSource, nextHitAtSource, existing?.hitAt, evalInfo.hitAt);\n"
        "      const sameSaved =\n"
        "        existing &&\n"
        "        (existing.status === 'Hit Stoploss' || existing.status === 'Stop Loss') &&\n"
        "        isArchivedRecordCompatible(existing, item) &&\n"
        "        !canUpgradeHitAt;\n"
        "      if (!sameSaved) {\n"
        "        const isBepHit =\n"
        "          evalInfo.isClosedBep === true ||\n"
        "          String(evalInfo.hitReason || '').trim().toUpperCase() === 'BEP';\n"
        "        state.archivedMap[key] = {\n"
        "          status: 'Hit Stoploss',\n"
        "          hitPrice: evalInfo.hitPrice,\n"
        "          hitAt: evalInfo.hitAt || Date.now(),\n"
        "          hitAtSource: nextHitAtSource,\n"
        "          hitAtRefineAttempts: 0,\n"
        "          hitAtLastTriedAt: 0,\n"
        "          hitAtExhausted: nextHitAtSource === 'candle_1m' || nextHitAtSource === 'manual',\n"
        "          hitReason: isBepHit ? 'BEP' : (evalInfo.hitReason || 'SL'),",
    )

    text = apply_exact(
        text, s, "app:manualEdit:HitAtSource",
        "HitAt: prevArch?.hitAt || origItem?.HitAt || existingItem?.HitAt || Date.now(),",
        "HitAt: prevArch?.hitAt || origItem?.HitAt || existingItem?.HitAt || Date.now(),\n"
        "          HitAtSource: prevArch?.hitAtSource || origItem?.HitAtSource || existingItem?.HitAtSource || 'manual',",
        marker="prevArch?.hitAtSource || origItem?.HitAtSource",
    )

    if builder_name:
        sync_block = (
            f"if (syncQueue.length > 0 && typeof {builder_name} === 'function') {{\n"
            f"      const entries = syncQueue.map(({{ key, item, evalInfo }}) => {{\n"
            f"        const payload = {builder_name}(item, evalInfo);\n"
            f"        return {{\n"
            f"          key,\n"
            f"          item,\n"
            f"          sig: typeof buildRecapSyncSignature === 'function' ? buildRecapSyncSignature(item, payload) : '',\n"
            f"          payload\n"
            f"        }};\n"
            f"      }});\n"
            f"      if (typeof syncClosedSignalsToSheet === 'function') {{\n"
            f"        void syncClosedSignalsToSheet(entries);\n"
            f"      }}\n"
            f"      // Jika Firestore sync memakai fungsi terpisah, teruskan entries.map((e) => e.payload) di sini.\n"
            f"    }}"
        )
    else:
        sync_block = (
            "// TODO: sambungkan builder payload + fungsi sync (lihat log dry-run)"
        )

    refine_block = APP_REFINE_TEMPLATE.replace("__PAYLOAD_SYNC_BLOCK__", sync_block)

    text = apply_regex(
        text, s, "app:insert:refineClosedHitTimes",
        r"(?m)^(async function refreshData\()",
        lambda m: refine_block + m.group(1),
        marker="async function refineClosedHitTimes()",
    )

    text = apply_exact(
        text, s, "app:syncClosed:HitAtSource:item",
        "              entry.item.HitAt = entry.payload.HitAt || null;",
        "              entry.item.HitAt = entry.payload.HitAt || null;\n"
        "              entry.item.HitAtSource = entry.payload.HitAtSource || entry.item.HitAtSource || '';",
        marker="entry.item.HitAtSource =",
    )

    text = apply_exact(
        text, s, "app:syncClosed:HitAtSource:sheetOrig",
        "                entry.item._sheetOrig.HitAt = entry.payload.HitAt || null;",
        "                entry.item._sheetOrig.HitAt = entry.payload.HitAt || null;\n"
        "                entry.item._sheetOrig.HitAtSource = entry.payload.HitAtSource || entry.item._sheetOrig.HitAtSource || '';",
        marker="entry.item._sheetOrig.HitAtSource =",
    )

    text = apply_exact(
        text, s, "app:refreshData:callRefine",
        "    const didNotifyHit = evaluateAndPersistAll(notifyArchived);\n"
        "    void maybeBootstrapRecapSheet();",
        "    const didNotifyHit = evaluateAndPersistAll(notifyArchived);\n"
        "    void refineClosedHitTimes();\n"
        "    void maybeBootstrapRecapSheet();",
        marker="void refineClosedHitTimes();",
    )

    return text, s


def patch_firebase_client_js(text: str, rel_path: str) -> Tuple[str, PatchStats]:
    s = PatchStats(rel_path)

    text = apply_exact(
        text, s, "fb:fields:1",
        "'EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt',",
        "'EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt', 'HitAtSource',",
        marker="'EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt', 'HitAtSource',",
    )

    text = apply_exact(
        text, s, "fb:fields:2",
        "'StartDate', 'Period', 'HitAt', 'HitAtWIB', 'Analysis', 'updatedAt'",
        "'StartDate', 'Period', 'HitAt', 'HitAtWIB', 'HitAtSource', 'Analysis', 'updatedAt'",
    )

    text = apply_exact(
        text, s, "fb:helpers:canRefineHitAt",
        "function formatHitAtWib(ms) {",
        FB_HELPERS_BLOCK + "function formatHitAtWib(ms) {",
        marker="function canRefineHitAt(",
    )

    text = apply_exact(
        text, s, "fb:normalize:base",
        "HitAt: isClosedStatus(status) ? (toNumOrNull(base.HitAt) || null) : null,",
        "HitAt: isClosedStatus(status) ? (toNumOrNull(base.HitAt) || null) : null,\n"
        "    HitAtSource: isClosedStatus(status) ? toStringOrEmpty(base.HitAtSource).trim() : '',",
        marker="toStringOrEmpty(base.HitAtSource).trim()",
    )

    text = apply_exact(
        text, s, "fb:recap:var",
        "  const hitAtMs = toNumOrNull(meta.HitAt) || null;",
        "  const hitAtMs = toNumOrNull(meta.HitAt) || null;\n"
        "  const hitAtSource = toStringOrEmpty(meta.HitAtSource).trim();",
        marker="const hitAtSource = toStringOrEmpty(meta.HitAtSource).trim();",
    )

    text = apply_exact(
        text, s, "fb:recap:field",
        "    HitAtWIB: hitAtMs ? formatHitAtWib(hitAtMs) : '',",
        "    HitAtWIB: hitAtMs ? formatHitAtWib(hitAtMs) : '',\n"
        "    HitAtSource: hitAtSource,",
        marker="HitAtSource: hitAtSource,",
    )

    text = apply_exact(
        text, s, "fb:parse:doc",
        "HitAt: toNumOrNull(d.HitAt),",
        "HitAt: toNumOrNull(d.HitAt),\n"
        "    HitAtSource: toStringOrEmpty(d.HitAtSource).trim(),",
        marker="toStringOrEmpty(d.HitAtSource).trim(),",
    )

    text = apply_exact(
        text, s, "fb:reopen:reset",
        "HitAt: null,",
        "HitAt: null,\n"
        "          HitAtSource: '',",
        marker="HitAtSource: '',",
    )

    text = apply_exact(
        text, s, "fb:auditTrackedFields",
        "  'Analysis', 'PostTradeNote'",
        "  'Analysis', 'PostTradeNote', 'HitAt', 'HitAtSource'",
        marker="'PostTradeNote', 'HitAt', 'HitAtSource'",
    )

    text = apply_exact(
        text, s, "fb:copyFieldLoop",
        "for (const key of ['EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt']) {",
        "for (const key of ['EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt', 'HitAtSource']) {",
    )

    sync_pattern = (
        r"(?P<ind>[ \t]*)const hitAtMs = toNumOrNull\(item\.HitAt\) \|\| null;\n"
        r"(?P=ind)const existingRawTab = String\(existing\.Tab \|\| ''\)\.trim\(\)\.toLowerCase\(\);\n"
        r"(?P=ind)const alreadyClosedSame =\n"
        r"(?P=ind)  normalizeSignalStatus\(existing\.Status\) === nextStatus &&\n"
        r"(?P=ind)  existingRawTab === nextTab\.toLowerCase\(\) &&\n"
        r"(?P=ind)  toStringOrEmpty\(existing\.HitReason\)\.trim\(\)\.toUpperCase\(\) === hitReasonVal\.toUpperCase\(\) &&\n"
        r"(?P=ind)  toStringOrEmpty\(existing\.TargetLevel\)\.trim\(\) === targetLevelVal;\n"
        r"(?P=ind)const mergedForRecap = \{\n"
        r"(?P=ind)  \.\.\.existing,\n"
        r"(?P=ind)  id: docId,\n"
        r"(?P=ind)  Status: nextStatus,\n"
        r"(?P=ind)  Tab: nextTab,\n"
        r"(?P=ind)  HitReason: hitReasonVal,\n"
        r"(?P=ind)  HitTargetLabel: hitTargetLabelVal,\n"
        r"(?P=ind)  TargetLevel: targetLevelVal,\n"
        r"(?P=ind)  HitPrice: hitPriceVal,\n"
        r"(?P=ind)  EffectiveAvg: effectiveAvgVal,\n"
        r"(?P=ind)  HitAt: hitAtMs\n"
        r"(?P=ind)\};\n"
        r"(?P=ind)if \(!alreadyClosedSame\) \{\n"
        r"(?P=ind)  const hitChanges = diffSignalFields\(existing, mergedForRecap\);\n"
        r"(?P=ind)  const nextAuditLog = appendAuditLog\(\n"
        r"(?P=ind)    existing\?\.auditLog,\n"
        r"(?P=ind)    buildAuditEntry\(\{ action: 'auto_hit', user, changes: hitChanges \}\)\n"
        r"(?P=ind)  \);\n"
        r"(?P=ind)  ops\.push\(\{\n"
        r"(?P=ind)    type: 'set',\n"
        r"(?P=ind)    ref: sigRef,\n"
        r"(?P=ind)    data: \{\n"
        r"(?P=ind)      Tab: nextTab,\n"
        r"(?P=ind)      Status: nextStatus,\n"
        r"(?P=ind)      HitReason: hitReasonVal,\n"
        r"(?P=ind)      HitTargetLabel: hitTargetLabelVal,\n"
        r"(?P=ind)      TargetLevel: targetLevelVal,\n"
        r"(?P=ind)      HitPrice: hitPriceVal,\n"
        r"(?P=ind)      EffectiveAvg: effectiveAvgVal,\n"
        r"(?P=ind)      HitAt: hitAtMs,\n"
        r"(?P=ind)      auditLog: nextAuditLog,\n"
        r"(?P=ind)      updatedAt: Date\.now\(\)\n"
        r"(?P=ind)    \},\n"
        r"(?P=ind)    opts: \{ merge: true \}\n"
        r"(?P=ind)  \}\);\n"
        r"(?P=ind)\}"
    )

    def build_sync_repl(m: re.Match) -> str:
        ind = m.group("ind")
        return (
            f"{ind}const hitAtMs = toNumOrNull(item.HitAt) || null;\n"
            f"{ind}const hitAtSourceVal = toStringOrEmpty(item.HitAtSource).trim();\n"
            f"{ind}const existingHitAtMs = toNumOrNull(existing.HitAt) || null;\n"
            f"{ind}const existingHitAtSourceVal = toStringOrEmpty(existing.HitAtSource).trim();\n"
            f"{ind}const existingRawTab = String(existing.Tab || '').trim().toLowerCase();\n"
            f"{ind}const sameCloseState =\n"
            f"{ind}  normalizeSignalStatus(existing.Status) === nextStatus &&\n"
            f"{ind}  existingRawTab === nextTab.toLowerCase() &&\n"
            f"{ind}  toStringOrEmpty(existing.HitReason).trim().toUpperCase() === hitReasonVal.toUpperCase() &&\n"
            f"{ind}  toStringOrEmpty(existing.TargetLevel).trim() === targetLevelVal;\n"
            f"{ind}const isRefiningHitAt =\n"
            f"{ind}  sameCloseState &&\n"
            f"{ind}  canRefineHitAt(existingHitAtSourceVal, hitAtSourceVal, existingHitAtMs, hitAtMs);\n"
            f"{ind}const alreadyClosedSame = sameCloseState && !isRefiningHitAt;\n"
            f"{ind}const mergedForRecap = {{\n"
            f"{ind}  ...existing,\n"
            f"{ind}  id: docId,\n"
            f"{ind}  Status: nextStatus,\n"
            f"{ind}  Tab: nextTab,\n"
            f"{ind}  HitReason: hitReasonVal,\n"
            f"{ind}  HitTargetLabel: hitTargetLabelVal,\n"
            f"{ind}  TargetLevel: targetLevelVal,\n"
            f"{ind}  HitPrice: hitPriceVal,\n"
            f"{ind}  EffectiveAvg: effectiveAvgVal,\n"
            f"{ind}  HitAt: hitAtMs,\n"
            f"{ind}  HitAtSource: hitAtSourceVal\n"
            f"{ind}}};\n"
            f"{ind}if (!alreadyClosedSame) {{\n"
            f"{ind}  const hitChanges = diffSignalFields(existing, mergedForRecap);\n"
            f"{ind}  const nextAuditLog = appendAuditLog(\n"
            f"{ind}    existing?.auditLog,\n"
            f"{ind}    buildAuditEntry({{\n"
            f"{ind}      action: isRefiningHitAt ? 'refine_hit_at' : 'auto_hit',\n"
            f"{ind}      user,\n"
            f"{ind}      changes: hitChanges\n"
            f"{ind}    }})\n"
            f"{ind}  );\n"
            f"{ind}  const patchData = isRefiningHitAt\n"
            f"{ind}    ? {{\n"
            f"{ind}        HitAt: hitAtMs,\n"
            f"{ind}        HitAtSource: hitAtSourceVal,\n"
            f"{ind}        auditLog: nextAuditLog,\n"
            f"{ind}        updatedAt: Date.now()\n"
            f"{ind}      }}\n"
            f"{ind}    : {{\n"
            f"{ind}        Tab: nextTab,\n"
            f"{ind}        Status: nextStatus,\n"
            f"{ind}        HitReason: hitReasonVal,\n"
            f"{ind}        HitTargetLabel: hitTargetLabelVal,\n"
            f"{ind}        TargetLevel: targetLevelVal,\n"
            f"{ind}        HitPrice: hitPriceVal,\n"
            f"{ind}        EffectiveAvg: effectiveAvgVal,\n"
            f"{ind}        HitAt: hitAtMs,\n"
            f"{ind}        HitAtSource: hitAtSourceVal,\n"
            f"{ind}        auditLog: nextAuditLog,\n"
            f"{ind}        updatedAt: Date.now()\n"
            f"{ind}      }};\n"
            f"{ind}  ops.push({{\n"
            f"{ind}    type: 'set',\n"
            f"{ind}    ref: sigRef,\n"
            f"{ind}    data: patchData,\n"
            f"{ind}    opts: {{ merge: true }}\n"
            f"{ind}  }});\n"
            f"{ind}}}"
        )

    text = apply_regex(
        text, s, "fb:sync:alreadyClosedSame+auditLog",
        sync_pattern,
        build_sync_repl,
        marker="isRefiningHitAt",
    )

    return text, s


# ==============================================================================
# Helper ZIP / Diff / Syntax check
# ==============================================================================

def find_zip_path(explicit: Optional[str]) -> Path:
    if explicit:
        p = Path(explicit)
        if not p.exists():
            sys.exit(f"ERROR: file zip tidak ditemukan: {p}")
        return p
    for cand in DEFAULT_ZIP_CANDIDATES:
        p = Path(cand)
        if p.exists():
            return p
    sys.exit(
        f"ERROR: tidak menemukan arsip default ({', '.join(DEFAULT_ZIP_CANDIDATES)}). "
        "Tentukan dengan --zip <path>."
    )


def detect_root_prefix(names: List[str]) -> str:
    for n in names:
        if n.endswith("shared/js/utils.js"):
            return n[: -len("shared/js/utils.js")]
    sys.exit("ERROR: tidak menemukan 'shared/js/utils.js' di dalam zip.")


def check_js_syntax(patched_map: dict[str, bytes]) -> List[str]:
    node_bin = shutil.which("node")
    if not node_bin:
        return ["[SKIP] `node` tidak ditemukan di PATH; pemeriksaan sintaks dilewati."]
    msgs: List[str] = []
    with tempfile.TemporaryDirectory(prefix="hitat_check_") as tmp:
        for rel, data in patched_map.items():
            tmp_file = Path(tmp) / (rel.replace("/", "__") + ".mjs")
            tmp_file.write_bytes(data)
            proc = subprocess.run(
                [node_bin, "--check", str(tmp_file)],
                capture_output=True,
                text=True,
            )
            if proc.returncode == 0:
                msgs.append(f"[OK]   syntax: {rel}")
            else:
                msgs.append(f"[FAIL] syntax: {rel}\n{proc.stderr.strip()}")
    return msgs


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Patch 2-tahap HitAt (1m -> 5m -> 15m -> 1d) + HitAtSource ke zip terminal-folktrader."
    )
    parser.add_argument("--zip", dest="zip_path", default=None, help="Path file zip input")
    parser.add_argument(
        "--out",
        dest="out_path",
        default=None,
        help="Path file zip output (default: <nama>-hitat-v2.zip)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Hanya tampilkan unified diff & laporan tanpa menulis file output",
    )
    parser.add_argument(
        "--diff",
        action="store_true",
        help="Tampilkan unified diff juga saat menulis file output",
    )
    parser.add_argument(
        "--context",
        type=int,
        default=3,
        help="Jumlah baris konteks unified diff (default: 3)",
    )
    parser.add_argument(
        "--allow-partial",
        action="store_true",
        help="Tetap tulis zip output walau ada hunk yang gagal cocok",
    )
    parser.add_argument(
        "--check-syntax",
        action="store_true",
        help="Jalankan `node --check` pada setiap file JS hasil patch",
    )
    parser.add_argument(
        "--in-place",
        action="store_true",
        help="Izinkan --out menimpa file --zip input",
    )
    args = parser.parse_args()

    zip_path = find_zip_path(args.zip_path)
    out_path = (
        Path(args.out_path)
        if args.out_path
        else zip_path.with_name(f"{zip_path.stem}-hitat-v2.zip")
    )

    if not args.dry_run and not args.in_place and out_path.resolve() == zip_path.resolve():
        sys.exit("ERROR: --out sama dengan --zip. Gunakan --in-place atau nama output berbeda.")

    with zipfile.ZipFile(zip_path, "r") as zin:
        names = zin.namelist()
        prefix = detect_root_prefix(names)

        targets = [
            (f"{prefix}shared/js/utils.js", patch_utils_js),
            (f"{prefix}shared/js/api.js", patch_api_js),
            (f"{prefix}apps/user/js/app.js", patch_app_js),
            (f"{prefix}apps/admin/js/app.js", patch_app_js),
            (f"{prefix}apps/user/js/firebase-client.js", patch_firebase_client_js),
            (f"{prefix}apps/admin/js/firebase-client.js", patch_firebase_client_js),
        ]

        patched_bytes: dict[str, bytes] = {}
        stats_list: List[PatchStats] = []
        diffs: List[str] = []

        print(f"Input zip : {zip_path}")
        print(f"Root      : {prefix or '(root)'}")
        print(f"Mode      : {'DRY-RUN (tidak menulis file)' if args.dry_run else f'APPLY -> {out_path}'}\n")

        for rel, patcher in targets:
            if rel not in names:
                st = PatchStats(rel, failed=1, errors=["file tidak ditemukan di dalam zip"])
                stats_list.append(st)
                continue

            raw = zin.read(rel)
            orig_text, eol = split_eol(raw)
            new_text, st = patcher(orig_text, rel)
            stats_list.append(st)

            if new_text != orig_text:
                patched_bytes[rel] = new_text.replace("\n", eol).encode("utf-8")
                if args.dry_run or args.diff:
                    u_diff = difflib.unified_diff(
                        orig_text.splitlines(),
                        new_text.splitlines(),
                        fromfile=f"a/{rel}",
                        tofile=f"b/{rel}",
                        n=args.context,
                        lineterm="",
                    )
                    diffs.append("\n".join(u_diff))

        if diffs:
            print("=== UNIFIED DIFF ===")
            print("\n\n".join(diffs))
            print("\n=== RINGKASAN PATCH ===")
        else:
            print("=== RINGKASAN PATCH ===")

        total_failed = 0
        for st in stats_list:
            total_failed += st.failed
            print(
                f"- {st.status:<15} {st.file_path} "
                f"(applied={st.applied}, skipped={st.skipped}, failed={st.failed})"
            )
            for note in st.notes:
                print(f"    i {note}")
            for err in st.errors:
                print(f"    ! {err}")

        syntax_failed = False
        if args.check_syntax and patched_bytes:
            print("\n=== CEK SINTAKS (node --check) ===")
            for msg in check_js_syntax(patched_bytes):
                print(msg)
                if msg.startswith("[FAIL]"):
                    syntax_failed = True

        if args.dry_run:
            if total_failed > 0 or syntax_failed:
                print("\nDry-run selesai DENGAN peringatan/error (cek baris `!` di atas).")
                return 1
            print("\nDry-run selesai bersih. Jalankan tanpa --dry-run untuk membuat zip hasil patch.")
            return 0

        if (total_failed > 0 or syntax_failed) and not args.allow_partial:
            print(
                "\nDIBATALKAN: zip output tidak ditulis karena ada hunk gagal atau error sintaks. "
                "Perbaiki anchor atau pakai --allow-partial jika memang disengaja."
            )
            return 1

        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_out = out_path.with_suffix(out_path.suffix + ".tmp")
        try:
            with zipfile.ZipFile(tmp_out, "w") as zout:
                for info in zin.infolist():
                    data = patched_bytes.get(info.filename)
                    if data is None:
                        data = zin.read(info.filename)
                    new_info = zipfile.ZipInfo(info.filename, date_time=info.date_time)
                    new_info.compress_type = info.compress_type
                    new_info.comment = info.comment
                    new_info.extra = info.extra
                    new_info.internal_attr = info.internal_attr
                    new_info.external_attr = info.external_attr
                    new_info.create_system = info.create_system
                    zout.writestr(new_info, data)
            os.replace(tmp_out, out_path)
        finally:
            if tmp_out.exists():
                tmp_out.unlink()

        print(f"\nSelesai. File hasil patch ditulis ke: {out_path}")
        return 0 if total_failed == 0 and not syntax_failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
