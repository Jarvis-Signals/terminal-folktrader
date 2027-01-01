/**
 * Folk Trader — Halaman Summary (Inspirasi Yahoo Finance)
 * Menampilkan Earnings Trends (EPS & Revenue vs Earnings), Analyst Insights
 * (Price Targets & Recommendations), dan Statistics (Valuation & Financial Highlights).
 */
import { CONFIG } from './config.js';
import { fetchYahooSummary, buildStockbitLogoProxyUrl } from './api.js';
import { initDisclaimer, isDisclaimerOpen } from './disclaimer.js';
import { initTour } from './tour.js';
import { initPWA } from './pwa.js';
import { escapeHtml } from './utils.js';

const THEME_KEY = 'dti_theme';
const LAST_SYMBOL_KEY = 'dti_summary_last_symbol';
const QUICK_SYMBOLS = ['BBCA', 'BBRI', 'BMRI', 'TLKM', 'ASII', 'ANTM', 'AKRA'];

const $ = (id) => document.getElementById(id);

const state = {
  symbol: 'BBCA.JK',
  raw: null,
  epsMode: 'normalized', // 'gaap' | 'normalized'
  revMode: 'quarterly'   // 'annual' | 'quarterly'
};

/* ---------------- Toast, Version & Modal Sync ---------------- */
let toastTimer = null;

function showToast(message, durationMs = 2900) {
  const toastEl = $('toast');
  if (!toastEl) return;
  toastEl.textContent = String(message || '');
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  const delayMs = Number.isFinite(Number(durationMs)) && Number(durationMs) > 0
    ? Number(durationMs)
    : 2900;
  toastTimer = setTimeout(() => {
    $('toast')?.classList.remove('show');
  }, delayMs);
}

function syncModalOpenClass() {
  const anyOpen = Boolean(
    isDisclaimerOpen() ||
    document.querySelector('.modal-backdrop.open')
  );
  document.body.classList.toggle('modal-open', anyOpen);
}

function applyAppVersion() {
  const label = `v${String(CONFIG.APP_VERSION || '1.5.6').replace(/^v/i, '')}`;
  document.querySelectorAll('[data-app-version]').forEach((el) => {
    el.textContent = label;
  });
}

/* ---------------- Theme Management ---------------- */
const THEME_ICONS = {
  system: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"></rect><path d="M8 21h8M12 17v4"></path></svg>',
  light: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>',
  dark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>'
};
const THEME_MODES = ['system', 'light', 'dark'];
let themeListenersBound = false;

function normalizeThemeMode(raw) {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

function getSystemTheme() {
  try {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function getSavedThemeMode() {
  try {
    return normalizeThemeMode(localStorage.getItem(THEME_KEY));
  } catch {
    return 'system';
  }
}

function syncThemeButtonUI(mode, resolved) {
  const btn = $('themeBtn');
  if (!btn) return;
  btn.setAttribute('data-theme-mode', mode);
  btn.innerHTML = THEME_ICONS[mode] || THEME_ICONS.system;
  const resolvedLabel = resolved === 'light' ? 'Terang' : 'Gelap';
  const meta = {
    system: {
      title: `Tema: Ikuti Perangkat (${resolvedLabel}) — klik untuk Terang`,
      aria: `Tema: Ikuti Perangkat (${resolvedLabel}), klik untuk ganti ke Terang`
    },
    light: {
      title: 'Tema: Terang — klik untuk Gelap',
      aria: 'Tema: Terang, klik untuk ganti ke Gelap'
    },
    dark: {
      title: 'Tema: Gelap — klik untuk Ikuti Perangkat',
      aria: 'Tema: Gelap, klik untuk ganti ke Ikuti Perangkat'
    }
  }[mode];
  btn.setAttribute('title', meta.title);
  btn.setAttribute('aria-label', meta.aria);
}

function applyTheme(theme, { persist = true, notify = false } = {}) {
  const mode = normalizeThemeMode(theme);
  const resolved = mode === 'system' ? getSystemTheme() : mode;
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.setAttribute('data-theme-mode', mode);
  const meta = $('themeColorMeta');
  if (meta) meta.setAttribute('content', resolved === 'light' ? '#ffffff' : '#12151b');
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', resolved);
  if (persist) {
    try { localStorage.setItem(THEME_KEY, mode); } catch {}
  }
  syncThemeButtonUI(mode, resolved);
  if (notify) {
    const label = mode === 'system'
      ? `Tema: Ikuti perangkat (${resolved === 'light' ? 'Terang' : 'Gelap'})`
      : `Tema: ${mode === 'light' ? 'Terang' : 'Gelap'}`;
    showToast(label, 1800);
  }
}

function initTheme() {
  applyTheme(getSavedThemeMode(), { persist: false, notify: false });
  if (themeListenersBound) return;
  themeListenersBound = true;
  $('themeBtn')?.addEventListener('click', () => {
    const cur = getSavedThemeMode();
    const next = THEME_MODES[(THEME_MODES.indexOf(cur) + 1) % THEME_MODES.length];
    applyTheme(next, { persist: true, notify: true });
  });
  try {
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: light)');
      const onSystemChange = () => {
        if (getSavedThemeMode() === 'system') {
          applyTheme('system', { persist: false, notify: false });
        }
      };
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onSystemChange);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(onSystemChange);
      }
    }
  } catch {}
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY || e.key === null) {
      applyTheme(getSavedThemeMode(), { persist: false, notify: false });
    }
  });
}

/* ---------------- Value Helpers ---------------- */
function rawNum(obj) {
  if (obj === null || obj === undefined) return NaN;
  if (typeof obj === 'number') return Number.isFinite(obj) ? obj : NaN;
  if (typeof obj === 'object' && 'raw' in obj) return Number.isFinite(Number(obj.raw)) ? Number(obj.raw) : NaN;
  const n = Number(obj);
  return Number.isFinite(n) ? n : NaN;
}

function normalizeSymbolInput(input) {
  const clean = String(input || '').trim().toUpperCase().replace(/[^A-Z0-9^._=-]/g, '');
  if (!clean) return 'BBCA.JK';
  if (clean.includes('.') || clean.startsWith('^') || clean.includes('=')) return clean;
  // Kode saham BEI umumnya 4 huruf
  if (/^[A-Z]{4}$/.test(clean)) return `${clean}.JK`;
  return clean;
}

function stripIdxSuffix(sym) {
  return String(sym || '').replace(/\.JK$/i, '').toUpperCase();
}

function fmtCompact(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '-';
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  return n.toFixed(2);
}

function fmtNum(val, decimals = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '-';
  return n.toLocaleString('id-ID', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtPct(val, alreadyPercent = false) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '-';
  const pct = alreadyPercent ? n : n * 100;
  return `${pct.toFixed(2)}%`;
}

function fmtPriceByCurrency(val, currency = 'IDR') {
  const n = Number(val);
  if (!Number.isFinite(n)) return '-';
  const isWhole = String(currency).toUpperCase() === 'IDR';
  return n.toLocaleString('id-ID', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2
  });
}

function setStatus(text, isError = false) {
  const el = $('statusText');
  if (el) el.textContent = text;
  const notice = $('smNotice');
  if (notice) {
    if (isError) {
      notice.hidden = false;
      notice.classList.add('is-error');
      notice.textContent = text;
    } else {
      notice.classList.remove('is-error');
      notice.hidden = true;
    }
  }
}

/* ---------------- Render Hero ---------------- */
function renderHero(data) {
  const price = data?.price || {};
  const profile = data?.assetProfile || {};
  const detail = data?.summaryDetail || {};
  const sym = price.symbol || state.symbol;
  const code = stripIdxSuffix(sym);
  const currency = price.currency || 'IDR';

  const logoEl = $('smLogo');
  if (logoEl) {
    const logoUrl = buildStockbitLogoProxyUrl(code);
    if (logoUrl && /^[A-Z0-9]{1,6}$/.test(code)) {
      logoEl.innerHTML = `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(code)}" loading="lazy" onerror="this.parentElement.textContent='${escapeHtml(code.slice(0, 4))}'" />`;
    } else {
      logoEl.textContent = code.slice(0, 4);
    }
  }

  $('smHeroTitle').textContent = `${price.longName || price.shortName || code} (${sym})`;
  const metaParts = [profile.sector, profile.industry, price.exchangeName || price.exchange].filter(Boolean);
  $('smHeroSub').textContent = metaParts.join(' · ') || 'Data Yahoo Finance';

  const curPrice = rawNum(price.regularMarketPrice);
  const chg = rawNum(price.regularMarketChange);
  const chgPct = rawNum(price.regularMarketChangePercent);
  $('smPrice').textContent = Number.isFinite(curPrice) ? `${currency} ${fmtPriceByCurrency(curPrice, currency)}` : '-';

  const chgEl = $('smChange');
  if (Number.isFinite(chg) && Number.isFinite(chgPct)) {
    const sign = chg > 0 ? '+' : '';
    chgEl.textContent = `${sign}${fmtPriceByCurrency(chg, currency)} (${sign}${(chgPct * 100).toFixed(2)}%)`;
    chgEl.className = `sm-change ${chg > 0 ? 'up' : chg < 0 ? 'down' : 'flat'}`;
  } else {
    chgEl.textContent = '-';
    chgEl.className = 'sm-change flat';
  }

  const low52 = rawNum(detail.fiftyTwoWeekLow);
  const high52 = rawNum(detail.fiftyTwoWeekHigh);
  $('smHeroMeta').textContent =
    Number.isFinite(low52) && Number.isFinite(high52)
      ? `Rentang 52W: ${fmtPriceByCurrency(low52, currency)} – ${fmtPriceByCurrency(high52, currency)}`
      : 'Data real-time / tertunda Yahoo Finance';
}

/* ---------------- Render EPS Chart ---------------- */
function renderEpsCard(data) {
  const container = $('smEpsChart');
  const sub = $('smEpsSub');
  const foot = $('smEpsFoot');
  const currency = data?.price?.currency || 'IDR';
  const curSymbol = currency === 'IDR' ? 'Rp' : '$';

  let points = [];
  if (state.epsMode === 'gaap' && Array.isArray(data?.earnings?.earningsChart?.quarterly)) {
    points = data.earnings.earningsChart.quarterly.map((q) => ({
      label: q.date || '-',
      actual: rawNum(q.actual),
      estimate: rawNum(q.estimate),
      isUpcoming: false
    }));
    const curQ = data?.earnings?.earningsChart?.currentQuarterEstimate;
    if (curQ !== undefined) {
      points.push({
        label: data.earnings.earningsChart.currentQuarterEstimateDate || 'Next Q',
        actual: NaN,
        estimate: rawNum(curQ),
        isUpcoming: true
      });
    }
  } else {
    const hist = Array.isArray(data?.earningsHistory?.history) ? data.earningsHistory.history : [];
    points = hist.map((h) => ({
      label: h.quarter?.fmt || (h.quarter?.raw ? new Date(h.quarter.raw * 1000).toISOString().slice(0, 7) : '-'),
      actual: rawNum(h.epsActual),
      estimate: rawNum(h.epsEstimate),
      isUpcoming: false
    }));
    const trend = Array.isArray(data?.earningsTrend?.trend) ? data.earningsTrend.trend : [];
    const curTrend = trend.find((t) => t.period === '0q');
    if (curTrend && Number.isFinite(rawNum(curTrend.earningsEstimate?.avg))) {
      points.push({
        label: curTrend.endDate || 'Est Q',
        actual: NaN,
        estimate: rawNum(curTrend.earningsEstimate.avg),
        isUpcoming: true
      });
    }
  }

  points = points.filter((p) => Number.isFinite(p.actual) || Number.isFinite(p.estimate));
  if (!points.length) {
    sub.textContent = 'Data EPS tidak tersedia untuk emiten ini.';
    container.innerHTML = '<div class="sm-empty">Data Earnings Per Share belum tersedia di Yahoo Finance.</div>';
    foot.innerHTML = '';
    return;
  }

  const lastPoint = points[points.length - 1];
  sub.innerHTML = Number.isFinite(lastPoint.estimate)
    ? `<strong>${escapeHtml(lastPoint.label)}</strong> <span>&#9675; Estimate ${curSymbol}${fmtNum(lastPoint.estimate, 2)}</span>`
    : `<strong>${escapeHtml(lastPoint.label)}</strong>`;

  const allVals = points.flatMap((p) => [p.actual, p.estimate]).filter(Number.isFinite);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const pad = Math.max(0.5, (rawMax - rawMin) * 0.25);
  const yMin = rawMin - pad;
  const yMax = rawMax + pad;

  const W = 520, H = 200, PL = 54, PR = 20, PT = 16, PB = 20;
  const iw = W - PL - PR;
  const ih = H - PT - PB;
  const yOf = (v) => PT + ih - ((v - yMin) / (yMax - yMin || 1)) * ih;
  const xOf = (i) => PL + ((i + 0.5) / points.length) * iw;

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const val = yMin + ((yMax - yMin) * i) / 4;
    const y = yOf(val);
    grid += `<line x1="${PL}" y1="${y.toFixed(1)}" x2="${W - PR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.2)" stroke-width="1"/>`;
    grid += `<text x="${PL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="10.5">${fmtNum(val, 2)}</text>`;
  }

  let refLine = '';
  if (Number.isFinite(lastPoint.estimate)) {
    const ry = yOf(lastPoint.estimate);
    refLine = `<line x1="${PL}" y1="${ry.toFixed(1)}" x2="${W - PR}" y2="${ry.toFixed(1)}" stroke="var(--text-muted)" stroke-dasharray="3 3" stroke-width="1"/>`;
  }

  let dots = '';
  points.forEach((p, idx) => {
    const cx = xOf(idx);
    if (Number.isFinite(p.estimate)) {
      const cy = yOf(p.estimate);
      if (p.isUpcoming) {
        dots += `<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${H - PB}" stroke="var(--text-muted)" stroke-dasharray="3 3" stroke-width="1"/>`;
      }
      dots += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="var(--bg-card)" stroke="var(--text-muted)" stroke-width="2"/>`;
    }
    if (Number.isFinite(p.actual)) {
      const cy = yOf(p.actual);
      const isBeat = !Number.isFinite(p.estimate) || p.actual >= p.estimate;
      dots += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="${isBeat ? '#00875a' : '#dc2626'}"/>`;
    }
  });

  container.innerHTML = `<svg class="sm-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Earnings Per Share">${grid}${refLine}${dots}</svg>`;

  foot.innerHTML = points.map((p) => {
    if (!Number.isFinite(p.actual)) {
      return `<div><div class="sm-eps-q">${escapeHtml(p.label)}</div><div class="sm-eps-status est">—<br/>Est</div></div>`;
    }
    const diff = Number.isFinite(p.estimate) ? p.actual - p.estimate : NaN;
    const isBeat = !Number.isFinite(diff) || diff >= 0;
    const diffTxt = Number.isFinite(diff) ? `${diff >= 0 ? '+' : ''}${curSymbol}${fmtNum(diff, 2)}` : `${curSymbol}${fmtNum(p.actual, 2)}`;
    return `<div><div class="sm-eps-q">${escapeHtml(p.label)}</div><div class="sm-eps-status ${isBeat ? 'beat' : 'miss'}">${isBeat ? 'Beat' : 'Missed'}<br/>${diffTxt}</div></div>`;
  }).join('');
}

/* ---------------- Render Revenue vs Earnings ---------------- */
function renderRevCard(data) {
  const container = $('smRevChart');
  const sub = $('smRevSub');

  const rawList = state.revMode === 'annual'
    ? data?.incomeStatementHistory?.incomeStatementHistory
    : data?.incomeStatementHistoryQuarterly?.incomeStatementHistory;

  const fallbackList = state.revMode === 'annual'
    ? data?.earnings?.financialsChart?.yearly
    : data?.earnings?.financialsChart?.quarterly;

  let items = [];
  if (Array.isArray(rawList) && rawList.length) {
    items = [...rawList].reverse().slice(-4).map((r) => {
      const rev = rawNum(r.totalRevenue);
      const earn = rawNum(r.netIncome);
      const label = r.endDate?.fmt || (r.endDate?.raw ? new Date(r.endDate.raw * 1000).toISOString().slice(0, 7) : '-');
      return {
        label,
        rev,
        earn,
        margin: Number.isFinite(rev) && rev > 0 && Number.isFinite(earn) ? (earn / rev) * 100 : NaN
      };
    });
  } else if (Array.isArray(fallbackList) && fallbackList.length) {
    items = fallbackList.slice(-4).map((r) => {
      const rev = rawNum(r.revenue);
      const earn = rawNum(r.earnings);
      return {
        label: String(r.date || '-'),
        rev,
        earn,
        margin: Number.isFinite(rev) && rev > 0 && Number.isFinite(earn) ? (earn / rev) * 100 : NaN
      };
    });
  }

  items = items.filter((it) => Number.isFinite(it.rev) || Number.isFinite(it.earn));
  if (!items.length) {
    sub.textContent = 'Data Revenue & Earnings tidak tersedia.';
    container.innerHTML = '<div class="sm-empty">Data laporan laba rugi belum tersedia di Yahoo Finance.</div>';
    return;
  }

  const last = items[items.length - 1];
  sub.innerHTML = [
    `<strong>${escapeHtml(last.label)}</strong>`,
    `<span><span class="sm-legend-dot" style="background:#1d6de5;"></span>Revenue ${fmtCompact(last.rev)}</span>`,
    `<span><span class="sm-legend-dot" style="background:#eab308;"></span>Earnings ${fmtCompact(last.earn)}</span>`,
    Number.isFinite(last.margin)
      ? `<span><span class="sm-legend-line" style="background:#059669;"></span>Profit Margin ${last.margin.toFixed(2)}%</span>`
      : ''
  ].filter(Boolean).join('');

  const maxBar = Math.max(...items.flatMap((it) => [Math.max(0, it.rev || 0), Math.max(0, it.earn || 0)]), 1) * 1.15;
  const margins = items.map((it) => it.margin).filter(Number.isFinite);
  const mMin = margins.length ? Math.min(...margins) - 2 : 0;
  const mMax = margins.length ? Math.max(...margins) + 2 : 100;

  const W = 520, H = 225, PL = 52, PR = 48, PT = 18, PB = 30;
  const iw = W - PL - PR;
  const ih = H - PT - PB;
  const yBar = (v) => PT + ih - (Math.max(0, v) / maxBar) * ih;
  const yMar = (v) => PT + ih - ((v - mMin) / (mMax - mMin || 1)) * ih;

  let grid = '';
  for (let i = 0; i <= 3; i++) {
    const val = (maxBar * i) / 3;
    const y = yBar(val);
    grid += `<line x1="${PL}" y1="${y.toFixed(1)}" x2="${W - PR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.2)" stroke-width="1"/>`;
    if (i > 0) {
      grid += `<text x="${PL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="10">${fmtCompact(val)}</text>`;
    }
    if (margins.length) {
      const mv = mMin + ((mMax - mMin) * i) / 3;
      grid += `<text x="${W - PR + 6}" y="${(y + 4).toFixed(1)}" text-anchor="start" fill="var(--text-muted)" font-size="10">${mv.toFixed(1)}%</text>`;
    }
  }

  let bars = '';
  let linePts = [];
  const slotW = iw / items.length;
  const bw = Math.min(34, slotW * 0.28);

  items.forEach((it, idx) => {
    const cx = PL + (idx + 0.5) * slotW;
    if (Number.isFinite(it.rev) && it.rev > 0) {
      const ry = yBar(it.rev);
      bars += `<rect x="${(cx - bw - 2).toFixed(1)}" y="${ry.toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - PB - ry).toFixed(1)}" rx="3" fill="${idx === items.length - 1 ? '#60a5fa' : '#1d6de5'}"/>`;
    }
    if (Number.isFinite(it.earn) && it.earn > 0) {
      const ey = yBar(it.earn);
      bars += `<rect x="${(cx + 2).toFixed(1)}" y="${ey.toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - PB - ey).toFixed(1)}" rx="3" fill="${idx === items.length - 1 ? '#facc15' : '#eab308'}"/>`;
    }
    bars += `<text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--text-muted)" font-size="10.5">${escapeHtml(it.label)}</text>`;
    if (Number.isFinite(it.margin)) {
      linePts.push([cx, yMar(it.margin)]);
    }
  });

  let lineSvg = '';
  if (linePts.length) {
    const d = linePts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    lineSvg = `<path d="${d}" fill="none" stroke="#059669" stroke-width="2"/>`;
    linePts.forEach(([x, y]) => {
      lineSvg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#059669"/>`;
    });
  }

  container.innerHTML = `<svg class="sm-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Revenue vs Earnings">${grid}${bars}${lineSvg}</svg>`;
}

/* ---------------- Render Analyst Insights ---------------- */
function renderTargetsCard(data) {
  const wrap = $('smTargetsBody');
  const fin = data?.financialData || {};
  const price = data?.price || {};
  const cur = rawNum(fin.currentPrice) || rawNum(price.regularMarketPrice);
  const low = rawNum(fin.targetLowPrice);
  const high = rawNum(fin.targetHighPrice);
  const avg = rawNum(fin.targetMeanPrice);
  const currency = price.currency || 'IDR';

  if (![low, high, avg].every(Number.isFinite) || high <= low) {
    wrap.innerHTML = '<div class="sm-empty">Target harga analis belum tersedia di Yahoo Finance untuk emiten ini.</div>';
    return;
  }

  const minBound = Math.min(low, Number.isFinite(cur) ? cur : low);
  const maxBound = Math.max(high, Number.isFinite(cur) ? cur : high);
  const span = maxBound - minBound || 1;
  const pctOf = (v) => Math.max(4, Math.min(96, ((v - minBound) / span) * 100));

  const avgPct = pctOf(avg);
  const curPct = Number.isFinite(cur) ? pctOf(cur) : avgPct;
  const clampBadge = (p) => Math.max(16, Math.min(84, p));
  const avgBadgePct = clampBadge(avgPct);
  const curBadgePct = clampBadge(curPct);

  wrap.innerHTML = `
    <div class="sm-target-wrap">
      <div class="sm-target-badge sm-target-badge--avg" style="left:${avgBadgePct.toFixed(1)}%;">
        ${fmtPriceByCurrency(avg, currency)}
        <small>Average</small>
      </div>
      <div class="sm-target-track">
        <span class="sm-target-dot sm-target-dot--low"></span>
        <span class="sm-target-dot sm-target-dot--high"></span>
        <span class="sm-target-dot sm-target-dot--avg" style="left:${avgPct.toFixed(1)}%;"></span>
        ${Number.isFinite(cur) ? `<span class="sm-target-dot sm-target-dot--cur" style="left:${curPct.toFixed(1)}%;"></span>` : ''}
        <span class="sm-target-end sm-target-end--low">${fmtPriceByCurrency(low, currency)}<small>Low</small></span>
        <span class="sm-target-end sm-target-end--high">${fmtPriceByCurrency(high, currency)}<small>High</small></span>
      </div>
      ${Number.isFinite(cur) ? `
      <div class="sm-target-badge sm-target-badge--cur" style="left:${curBadgePct.toFixed(1)}%;">
        ${fmtPriceByCurrency(cur, currency)}
        <small>Current</small>
      </div>` : ''}
    </div>
  `;
}

function renderRecsCard(data) {
  const wrap = $('smRecsChart');
  const trend = Array.isArray(data?.recommendationTrend?.trend) ? data.recommendationTrend.trend : [];
  if (!trend.length) {
    wrap.innerHTML = '<div class="sm-empty">Rekomendasi analis belum tersedia untuk emiten ini.</div>';
    return;
  }

  const monthLabel = (offset) => {
    const d = new Date();
    d.setMonth(d.getMonth() + offset);
    return d.toLocaleString('en-US', { month: 'short' });
  };

  const rows = [...trend].reverse().slice(-4).map((r) => {
    const off = r.period === '0m' ? 0 : parseInt(String(r.period), 10) || 0;
    const sb = rawNum(r.strongBuy) || 0;
    const b = rawNum(r.buy) || 0;
    const h = rawNum(r.hold) || 0;
    const s = rawNum(r.sell) || 0;
    const ss = rawNum(r.strongSell) || 0;
    return { label: monthLabel(off), sb, b, h, s, ss, total: sb + b + h + s + ss };
  });

  const maxTotal = Math.max(...rows.map((r) => r.total), 1);
  const W = 320, H = 165, PT = 22, PB = 26, PL = 10, PR = 10;
  const ih = H - PT - PB;
  const slotW = (W - PL - PR) / rows.length;
  const bw = Math.min(26, slotW * 0.48);

  const colors = [
    ['sb', '#0f766e'],
    ['b', '#65a30d'],
    ['h', '#facc15'],
    ['s', '#f97316'],
    ['ss', '#dc2626']
  ];

  let bars = '';
  rows.forEach((r, idx) => {
    const cx = PL + (idx + 0.5) * slotW;
    let curY = H - PB;
    for (const [k, color] of [...colors].reverse()) {
      const val = r[k];
      if (!val) continue;
      const bh = (val / maxTotal) * ih;
      curY -= bh;
      bars += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${curY.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${color}"/>`;
      if (bh >= 14) {
        bars += `<text x="${cx.toFixed(1)}" y="${(curY + bh / 2 + 3.5).toFixed(1)}" text-anchor="middle" fill="${k === 'h' ? '#111' : '#fff'}" font-size="9.5" font-weight="700">${val}</text>`;
      }
    }
    bars += `<text x="${cx.toFixed(1)}" y="${(curY - 5).toFixed(1)}" text-anchor="middle" fill="var(--text-main)" font-size="10.5" font-weight="800">${r.total}</text>`;
    bars += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="var(--text-muted)" font-size="10.5">${escapeHtml(r.label)}</text>`;
  });

  wrap.innerHTML = `<svg class="sm-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Analyst Recommendations">${bars}</svg>`;
}

/* ---------------- Render Statistics ---------------- */
function renderStats(data) {
  const detail = data?.summaryDetail || {};
  const ks = data?.defaultKeyStatistics || {};
  const fin = data?.financialData || {};
  const price = data?.price || {};
  const currency = price.currency || 'IDR';

  const valRows = [
    ['Market Cap', Number.isFinite(rawNum(price.marketCap || detail.marketCap)) ? fmtCompact(rawNum(price.marketCap || detail.marketCap)) : '-'],
    ['Enterprise Value', fmtCompact(rawNum(ks.enterpriseValue))],
    ['Trailing P/E', fmtNum(rawNum(detail.trailingPE))],
    ['Forward P/E', fmtNum(rawNum(detail.forwardPE || ks.forwardPE))],
    ['PEG Ratio (5yr exp)', fmtNum(rawNum(ks.pegRatio))],
    ['Price / Sales', fmtNum(rawNum(detail.priceToSalesTrailing12Months))],
    ['Price / Book', fmtNum(rawNum(ks.priceToBook))],
    ['EV / Revenue', fmtNum(rawNum(ks.enterpriseToRevenue))],
    ['EV / EBITDA', fmtNum(rawNum(ks.enterpriseToEbitda))],
    ['Beta (5Y Monthly)', fmtNum(rawNum(detail.beta || ks.beta))],
    ['Dividend Yield', fmtPct(rawNum(detail.dividendYield))],
    ['52-Week High', fmtPriceByCurrency(rawNum(detail.fiftyTwoWeekHigh), currency)],
    ['52-Week Low', fmtPriceByCurrency(rawNum(detail.fiftyTwoWeekLow), currency)]
  ];

  const finRows = [
    ['Profit Margin', fmtPct(rawNum(fin.profitMargins || ks.profitMargins))],
    ['Operating Margin (ttm)', fmtPct(rawNum(fin.operatingMargins))],
    ['Return on Assets (ttm)', fmtPct(rawNum(fin.returnOnAssets))],
    ['Return on Equity (ttm)', fmtPct(rawNum(fin.returnOnEquity))],
    ['Revenue (ttm)', fmtCompact(rawNum(fin.totalRevenue))],
    ['Revenue Per Share', fmtNum(rawNum(fin.revenuePerShare))],
    ['Gross Profit (ttm)', fmtCompact(rawNum(fin.grossProfits))],
    ['EBITDA', fmtCompact(rawNum(fin.ebitda))],
    ['Net Income Avail to Common', fmtCompact(rawNum(ks.netIncomeToCommon))],
    ['Diluted EPS (ttm)', fmtNum(rawNum(ks.trailingEps))],
    ['Total Cash (mrq)', fmtCompact(rawNum(fin.totalCash))],
    ['Total Debt (mrq)', fmtCompact(rawNum(fin.totalDebt))],
    ['Debt / Equity (mrq)', fmtNum(rawNum(fin.debtToEquity))],
    ['Current Ratio (mrq)', fmtNum(rawNum(fin.currentRatio))],
    ['Free Cash Flow', fmtCompact(rawNum(fin.freeCashflow))]
  ];

  $('smValuationBody').innerHTML = valRows
    .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('');
  $('smFinancialBody').innerHTML = finRows
    .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('');
}

/* ---------------- Data Loading ---------------- */
function syncChips() {
  const activeCode = stripIdxSuffix(state.symbol);
  document.querySelectorAll('.sm-chip').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.sym === activeCode);
  });
}

async function loadSummary(rawInput) {
  const symbol = normalizeSymbolInput(rawInput);
  state.symbol = symbol;
  try { localStorage.setItem(LAST_SYMBOL_KEY, symbol); } catch {}
  const inputEl = $('smSearchInput');
  if (inputEl) inputEl.value = stripIdxSuffix(symbol);
  syncChips();
  setStatus(`Memuat ringkasan ${symbol} dari Yahoo Finance...`);

  try {
    const data = await fetchYahooSummary(symbol);
    state.raw = data;
    renderHero(data);
    renderEpsCard(data);
    renderRevCard(data);
    renderTargetsCard(data);
    renderRecsCard(data);
    renderStats(data);
    setStatus(`Ringkasan ${symbol} aktif · Sumber: Yahoo Finance`);
    const url = new URL(window.location.href);
    url.searchParams.set('symbol', symbol);
    window.history.replaceState({}, '', url.toString());
  } catch (err) {
    console.warn('loadSummary error:', err);
    setStatus(`Gagal memuat summary ${symbol}: ${err?.message || 'cek deployment Cloudflare Worker (?summary=)'}`, true);
  }
}

function init() {
  initTheme();
  applyAppVersion();
  const pageMode = document.body.dataset.appMode === 'admin' || document.body.classList.contains('role-admin')
    ? 'admin'
    : 'user';
  initDisclaimer({ onModalChange: syncModalOpenClass, bindEscape: true });
  initTour({ mode: pageMode, page: 'summary', auto: false, bindEscape: true, onModalChange: syncModalOpenClass });
  initPWA({ showToast, onModalChange: syncModalOpenClass, onRefresh: () => loadSummary(state.symbol) });

  const chipsWrap = $('smChips');
  if (chipsWrap) {
    chipsWrap.innerHTML = QUICK_SYMBOLS
      .map((s) => `<button type="button" class="sm-chip" data-sym="${s}">${s}</button>`)
      .join('');
    chipsWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('.sm-chip');
      if (!btn?.dataset.sym) return;
      loadSummary(btn.dataset.sym);
    });
  }

  $('smSearchForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('smSearchInput')?.value || '';
    if (!val.trim()) return;
    loadSummary(val);
  });

  document.querySelectorAll('[data-eps-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.epsMode = btn.dataset.epsMode;
      document.querySelectorAll('[data-eps-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.raw) renderEpsCard(state.raw);
    });
  });

  document.querySelectorAll('[data-rev-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.revMode = btn.dataset.revMode;
      document.querySelectorAll('[data-rev-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.raw) renderRevCard(state.raw);
    });
  });

  const urlSym = new URLSearchParams(window.location.search).get('symbol');
  let initial = urlSym || '';
  if (!initial) {
    try { initial = localStorage.getItem(LAST_SYMBOL_KEY) || ''; } catch {}
  }
  loadSummary(initial || 'BBCA.JK');
}

document.addEventListener('DOMContentLoaded', init);
