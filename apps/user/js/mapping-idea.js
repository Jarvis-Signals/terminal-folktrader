import { CONFIG } from './config.js';
import { initDisclaimer, isDisclaimerOpen, closeDisclaimerModal } from './disclaimer.js';
import { initTour, isTourOpen, closeTour } from './tour.js';
import { initPWA } from './pwa.js';
import {
  escapeHtml,
  parsePrice,
  calcPct,
  calcRR,
  buildStockbitLogoUrl
} from './utils.js';
import {
  isGlobalFirebaseConfigured,
  subscribeGlobalIdeas
} from './mapping-idea-firebase.js';
import { mountIdeaUpdates, unmountIdeaUpdates } from './idea-updates.js';
import {
  stripColorTags,
  tokenizeColorLines,
  stripColorSentinels,
  restoreColorTokens
} from './text-color.js';

const THEME_KEY = 'dti_theme';
const BOOKMARKS_KEY = 'dti_mi_bookmarks';
const VALID_CATEGORIES = new Set(['All', 'IDX', 'Crypto', 'Forex', 'Komoditas', 'Saved']);
const VALID_BIASES = new Set(['All', 'Bullish', 'Bearish', 'Neutral']);
const VALID_STATUSES = new Set(['All', 'Active', 'Target Hit', 'Stoploss Hit', 'BE', 'Invalid']);
const IDEA_STATUS_LIST = ['Active', 'Target Hit', 'Stoploss Hit', 'BE', 'Invalid'];
const YAHOO_SYMBOL_REGEX = /^[A-Z0-9^._=-]{1,20}$/;

function normalizeIdeaStatus(raw) {
  const s = String(raw || '').trim();
  return IDEA_STATUS_LIST.includes(s) ? s : 'Active';
}

function getStatusMeta(status) {
  const s = normalizeIdeaStatus(status);
  if (s === 'Target Hit') {
    return {
      key: 'tp',
      value: 'Target Hit',
      label: 'Target Hit',
      shortLabel: 'Hit TP',
      badgeText: 'HIT TP',
      iconSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'
    };
  }
  if (s === 'Stoploss Hit') {
    return {
      key: 'sl',
      value: 'Stoploss Hit',
      label: 'Stoploss Hit',
      shortLabel: 'Hit SL',
      badgeText: 'HIT SL',
      iconSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>'
    };
  }
  if (s === 'BE') {
    return {
      key: 'be',
      value: 'BE',
      label: 'BE',
      shortLabel: 'Breakeven',
      badgeText: 'BE',
      iconSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line></svg>'
    };
  }
  if (s === 'Invalid') {
    return {
      key: 'inv',
      value: 'Invalid',
      label: 'Invalid',
      shortLabel: 'Invalid / Closed',
      badgeText: 'INVALID',
      iconSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"></line></svg>'
    };
  }
  return {
    key: 'active',
    value: 'Active',
    label: 'Active',
    shortLabel: 'Active',
    badgeText: 'ACTIVE',
    iconSvg: '<span class="mi-status-pulse" aria-hidden="true"></span>'
  };
}

function renderStatusBadgeHtml(status, { compact = false, autoTrack = false } = {}) {
  const sm = getStatusMeta(status);
  const cls = compact ? `mi-card-status-pill is-${sm.key}` : `mi-status-badge is-${sm.key}`;
  const text = compact ? sm.badgeText : sm.shortLabel;
  const autoTag = sm.key === 'active' && autoTrack
    ? (compact ? ' <span class="mi-auto-dot" title="Auto-cek harga aktif" aria-label="Auto-cek aktif"></span>' : '')
    : '';
  return `<span class="${cls}" title="Status: ${escapeHtml(sm.shortLabel)}">${sm.iconSvg}<span>${escapeHtml(text)}</span>${autoTag}</span>`;
}

function suggestYahooSymbol(category, ticker) {
  const cat = String(category || '').trim();
  const raw = String(ticker || '').trim().toUpperCase();
  if (!raw) return { symbol: '', hint: '' };

  if (cat === 'IDX') {
    const clean = raw.replace(/[^A-Z0-9.]/g, '');
    if (!clean) return { symbol: '', hint: '' };
    const sym = clean.endsWith('.JK') ? clean : `${clean}.JK`;
    return { symbol: sym, hint: `Saran IDX memakai suffix .JK (${sym}).` };
  }

  if (cat === 'Crypto') {
    let clean = raw.replace(/\s+/g, '');
    if (clean.includes('/')) {
      const parts = clean.split('/').filter(Boolean);
      const base = (parts[0] || '').replace(/[^A-Z0-9]/g, '');
      let quote = (parts[1] || 'USD').replace(/[^A-Z0-9]/g, '');
      if (quote === 'USDT' || quote === 'USDC') quote = 'USD';
      const sym = base && quote ? `${base}-${quote}` : '';
      return { symbol: YAHOO_SYMBOL_REGEX.test(sym) ? sym : '', hint: sym ? `Dipetakan dari ${raw} → ${sym}.` : '' };
    }
    clean = clean.replace(/[^A-Z0-9-]/g, '');
    if (clean.includes('-')) {
      const sym = clean.replace(/-USDT$/, '-USD').replace(/-USDC$/, '-USD');
      return { symbol: YAHOO_SYMBOL_REGEX.test(sym) ? sym : '', hint: '' };
    }
    if (/^[A-Z0-9]{2,10}USDT$/.test(clean)) {
      const sym = `${clean.slice(0, -4)}-USD`;
      return { symbol: sym, hint: `Dipetakan ke pasangan USD (${sym}).` };
    }
    if (/^[A-Z0-9]{2,10}USDC$/.test(clean)) {
      const sym = `${clean.slice(0, -4)}-USD`;
      return { symbol: sym, hint: `Dipetakan ke pasangan USD (${sym}).` };
    }
    if (/^[A-Z0-9]{2,10}USD$/.test(clean) && clean.length > 3) {
      const sym = `${clean.slice(0, -3)}-USD`;
      return { symbol: sym, hint: `Dipetakan ke format Yahoo (${sym}).` };
    }
    if (/^[A-Z0-9]{2,10}$/.test(clean)) {
      const sym = `${clean}-USD`;
      return { symbol: sym, hint: `Saran pasangan Crypto USD (${sym}).` };
    }
    return { symbol: '', hint: 'Masukkan format Yahoo seperti BTC-USD atau ETH-USD.' };
  }

  if (cat === 'Forex') {
    const clean = raw.replace(/[^A-Z0-9=]/g, '');
    if (clean.endsWith('=X') && YAHOO_SYMBOL_REGEX.test(clean)) {
      return { symbol: clean, hint: '' };
    }
    if (/^[A-Z]{6}$/.test(clean)) {
      const sym = `${clean}=X`;
      return { symbol: sym, hint: `Dipetakan ke format Forex Yahoo (${sym}). Cek selisih spread broker.` };
    }
    return { symbol: '', hint: 'Masukkan format Forex Yahoo seperti EURUSD=X atau USDJPY=X.' };
  }

  if (cat === 'Komoditas') {
    const compact = raw.replace(/[^A-Z0-9]/g, '');
    if (/^(XAU|GOLD|EMAS)/.test(compact)) {
      return {
        symbol: '',
        hint: 'Perhatian: Komoditas spot (XAU/USD) berbeda dengan futures Yahoo (GC=F). Isi manual jika tetap ingin memantau futures, atau biarkan OFF.'
      };
    }
    if (/^(XAG|SILVER|PERAK)/.test(compact)) {
      return {
        symbol: '',
        hint: 'Perhatian: Perak spot (XAG/USD) berbeda dengan futures Yahoo (SI=F). Isi manual atau biarkan OFF.'
      };
    }
    if (/^(WTI|USOIL|CL)/.test(compact)) {
      return {
        symbol: '',
        hint: 'Perhatian: Minyak spot berbeda dengan futures Yahoo (CL=F). Isi manual atau biarkan OFF.'
      };
    }
    return {
      symbol: '',
      hint: 'Komoditas tidak diisi otomatis karena harga futures Yahoo bisa berbeda dengan harga spot broker.'
    };
  }

  return { symbol: '', hint: '' };
}

function formatPriceInputClean(num) {
  if (!Number.isFinite(num)) return '';
  if (Math.abs(num) >= 100 && Number.isInteger(num)) return String(num);
  return String(Number(num.toFixed(Math.abs(num) < 1 ? 6 : 4)));
}

const initialParams = new URLSearchParams(window.location.search);
const initialCatRaw = initialParams.get('cat') || 'All';

const state = {
  ideas: [],
  loaded: false,
  loadError: false,
  category: VALID_CATEGORIES.has(initialCatRaw) ? initialCatRaw : 'All',
  status: 'All',
  bias: 'All',
  sort: 'newest',
  search: '',
  activeIdeaId: initialParams.get('idea') || '',
  highlightId: '',
  savedScrollY: 0,
  bookmarks: loadBookmarks(),
  lightboxZoomed: false,
  lastTriggerEl: null
};

const dom = {
  widgetTop: document.getElementById('miWidgetTop'),
  themeBtn: document.getElementById('themeBtn'),
  themeColorMeta: document.getElementById('themeColorMeta'),
  statusStrip: document.getElementById('statusStrip'),
  statusText: document.getElementById('statusText'),
  // Feed
  feedView: document.getElementById('miFeedView'),
  outcomeStats: document.getElementById('miOutcomeStats'),
  biasStats: document.getElementById('miBiasStats'),
  countText: document.getElementById('miCountText'),
  chips: Array.from(document.querySelectorAll('.mi-chip[data-cat]')),
  savedCount: document.getElementById('miSavedCount'),
  searchInput: document.getElementById('miSearchInput'),
  searchClearBtn: document.getElementById('miSearchClearBtn'),
  statusSelect: document.getElementById('miStatusSelect'),
  biasSelect: document.getElementById('miBiasSelect'),
  sortSelect: document.getElementById('miSortSelect'),
  feed: document.getElementById('miFeed'),
  // Detail
  detailView: document.getElementById('miDetailView'),
  detailContent: document.getElementById('miDetailContent'),
  backToFeedBtn: document.getElementById('miBackToFeedBtn'),
  detailTopBookmarkBtn: document.getElementById('miDetailTopBookmarkBtn'),
  detailTopCopyBtn: document.getElementById('miDetailTopCopyBtn'),
  // Lightbox
  lightboxModal: document.getElementById('miLightboxModal'),
  lightboxStage: document.getElementById('miLightboxStage'),
  lightboxImg: document.getElementById('miLightboxImg'),
  lightboxCap: document.getElementById('miLightboxCap'),
  lightboxZoomBtn: document.getElementById('miLightboxZoomBtn'),
  lightboxZoomLabel: document.getElementById('miLightboxZoomLabel'),
  lightboxCloseBtn: document.getElementById('miLightboxCloseBtn'),
  toast: document.getElementById('toast')
};

// ========================================================
// Utilities: Storage, Theme, Toast, Dates & Bias Meta
// ========================================================
function loadBookmarks() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map((id) => String(id))) : new Set();
  } catch {
    return new Set();
  }
}

function saveBookmarks() {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(Array.from(state.bookmarks)));
  } catch {
    // Abaikan jika penyimpanan browser diblokir (mode privat)
  }
}

function syncSavedCountBadge() {
  if (!dom.savedCount) return;
  const count = state.bookmarks.size;
  dom.savedCount.textContent = String(count);
  dom.savedCount.hidden = count === 0;
}

let toastTimer = null;
function showToast(msg, duration = 2500) {
  if (!dom.toast) return;
  dom.toast.textContent = msg;
  dom.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('show'), duration);
}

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
  if (!dom.themeBtn) return;
  dom.themeBtn.setAttribute('data-theme-mode', mode);
  dom.themeBtn.innerHTML = THEME_ICONS[mode] || THEME_ICONS.system;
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
  dom.themeBtn.setAttribute('title', meta.title);
  dom.themeBtn.setAttribute('aria-label', meta.aria);
}

function initTheme() {
  applyTheme(getSavedThemeMode(), { persist: false, notify: false });
  if (themeListenersBound) return;
  themeListenersBound = true;
  dom.themeBtn?.addEventListener('click', () => {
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
  } catch {
    // Abaikan
  }
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY || e.key === null) {
      applyTheme(getSavedThemeMode(), { persist: false, notify: false });
    }
  });
}

function applyTheme(theme, { persist = true, notify = false } = {}) {
  const mode = normalizeThemeMode(theme);
  const t = mode === 'system' ? getSystemTheme() : mode;
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.setAttribute('data-theme-mode', mode);
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {
      // Abaikan
    }
  }
  if (dom.themeColorMeta) {
    dom.themeColorMeta.setAttribute('content', t === 'light' ? '#ffffff' : '#12151b');
  }
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
  syncThemeButtonUI(mode, t);
  if (notify) {
    const label = mode === 'system'
      ? `Tema: Ikuti perangkat (${t === 'light' ? 'Terang' : 'Gelap'})`
      : `Tema: ${mode === 'light' ? 'Terang' : 'Gelap'}`;
    showToast(label, 1800);
  }
}

function syncStickyOffset() {
  if (!dom.widgetTop) return;
  const h = Math.round(dom.widgetTop.getBoundingClientRect().height);
  if (h > 0) {
    document.documentElement.style.setProperty('--mi-sticky-top', `${h + 14}px`);
  }
}

const MONTH_SHORT_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function formatWibDateTime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const d = new Date(n + 7 * 3600 * 1000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTH_SHORT_ID[d.getUTCMonth()] || '';
  const yyyy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dd} ${mon} ${yyyy}, ${hh}:${min} WIB`;
}

function formatShortWibDate(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const nowWib = new Date(Date.now() + 7 * 3600 * 1000);
  const d = new Date(n + 7 * 3600 * 1000);
  const base = `${d.getUTCDate()} ${MONTH_SHORT_ID[d.getUTCMonth()] || ''}`;
  return d.getUTCFullYear() === nowWib.getUTCFullYear() ? base : `${base} ${d.getUTCFullYear()}`;
}

function formatRelativeTimeId(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const diffSec = Math.floor((Date.now() - n) / 1000);
  if (diffSec < 45) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 14) return `${diffDay} hari lalu`;
  return formatShortWibDate(n);
}

function isIdeaUpdated(item) {
  return Number.isFinite(Number(item?.updatedAtMs)) &&
    Number.isFinite(Number(item?.createdAtMs)) &&
    Number(item.updatedAtMs) > Number(item.createdAtMs) + 60000;
}

function getEffectiveTimeMeta(item) {
  const updated = isIdeaUpdated(item);
  const ts = updated ? Number(item.updatedAtMs) : Number(item.createdAtMs);
  const verb = updated ? 'Diperbarui' : 'Dipublikasikan';
  return {
    ts,
    updated,
    verb,
    relative: `${verb} ${formatRelativeTimeId(ts)}`,
    shortRelative: formatRelativeTimeId(ts),
    exactWib: formatWibDateTime(ts)
  };
}

function safeHref(url) {
  const s = String(url || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function getBiasMeta(bias) {
  if (bias === 'Bullish') {
    return {
      key: 'bull',
      label: 'Bullish',
      shortLabel: 'Long / Bullish',
      iconSvg: '<svg viewBox="0 0 18 18" width="14" height="14" fill="none" aria-hidden="true"><path fill="currentColor" d="M12 7.414V12h2V4H6v2h4.586L3.293 13.293l1.414 1.414z"></path></svg>'
    };
  }
  if (bias === 'Bearish') {
    return {
      key: 'bear',
      label: 'Bearish',
      shortLabel: 'Short / Bearish',
      iconSvg: '<svg viewBox="0 0 18 18" width="14" height="14" fill="none" aria-hidden="true"><path fill="currentColor" d="M12 10.586V6h2v8H6v-2h4.586L3.293 4.707l1.414-1.414z"></path></svg>'
    };
  }
  return {
    key: 'neut',
    label: 'Neutral',
    shortLabel: 'Neutral / Sideways',
    iconSvg: '<svg viewBox="0 0 18 18" width="14" height="14" fill="none" aria-hidden="true"><path fill="currentColor" d="M11.586 8H3v2h8.586l-3.293 3.293 1.414 1.414L15.414 9 9.707 3.293 8.293 4.707z"></path></svg>'
  };
}

// ========================================================
// Instrument Logo Badges & Stylized Chart Placeholder
// ========================================================
function getTickerBadgeSpec(item) {
  const ticker = String(item?.ticker || '').trim().toUpperCase();
  const cat = String(item?.category || '').trim();
  const cleanAlpha = ticker.replace(/[^A-Z0-9]/g, '');

  if (cat === 'IDX' && ticker) {
    const stockbitUrl = buildStockbitLogoUrl({ Ticker: ticker, Market: 'IDX' });
    return {
      cls: 'is-idx',
      text: cleanAlpha.slice(0, 2) || 'IX',
      imgSrc: stockbitUrl
    };
  }
  if (/^(XAU|GOLD|EMAS)/.test(cleanAlpha)) {
    return { cls: 'is-gold', text: 'Au', imgSrc: '' };
  }
  if (/^(XAG|SILVER|PERAK)/.test(cleanAlpha)) {
    return { cls: 'is-silver', text: 'Ag', imgSrc: '' };
  }
  if (/^(CL|WTI|BRENT|OIL|UKOIL|USOIL)/.test(cleanAlpha)) {
    return { cls: 'is-oil', text: 'OIL', imgSrc: '' };
  }
  if (cleanAlpha.startsWith('BTC')) {
    return { cls: 'is-btc', text: '₿', imgSrc: '' };
  }
  if (cleanAlpha.startsWith('ETH')) {
    return { cls: 'is-eth', text: 'Ξ', imgSrc: '' };
  }
  if (cleanAlpha.startsWith('SOL')) {
    return { cls: 'is-sol', text: 'S', imgSrc: '' };
  }
  if (cat === 'Forex') {
    return { cls: 'is-fx', text: cleanAlpha.slice(0, 2) || 'FX', imgSrc: '' };
  }
  if (cat === 'IDX') {
    return { cls: 'is-idx', text: 'IX', imgSrc: '' };
  }
  const fallback = cleanAlpha.slice(0, 2) || cat.slice(0, 2).toUpperCase() || 'MI';
  return { cls: '', text: fallback, imgSrc: '' };
}

function renderSymbolBadgeHtml(item, sizeClass = '') {
  const spec = getTickerBadgeSpec(item);
  const cls = ['mi-symbol-badge', spec.cls, sizeClass].filter(Boolean).join(' ');
  const label = escapeHtml(item?.ticker || item?.category || 'MI');
  if (spec.imgSrc) {
    return `<span class="${cls}" title="${label}"><img src="${escapeHtml(spec.imgSrc)}" alt="" loading="lazy" data-fallback-text="${escapeHtml(spec.text)}" /></span>`;
  }
  return `<span class="${cls}" title="${label}" aria-hidden="true">${escapeHtml(spec.text)}</span>`;
}

function renderChartPlaceholderHtml(item, extraClass = '') {
  const bm = getBiasMeta(item?.bias);
  const stroke = bm.key === 'bull' ? '#00c875' : bm.key === 'bear' ? '#f04444' : '#f59e0b';
  const fillId = `miGrad_${bm.key}`;
  const pathD = bm.key === 'bull'
    ? 'M0,155 L42,140 L84,148 L130,118 L178,124 L228,90 L276,98 L330,62 L380,48 L400,40'
    : bm.key === 'bear'
      ? 'M0,50 L44,64 L88,54 L138,88 L184,78 L236,114 L286,108 L340,142 L400,158'
      : 'M0,108 L46,94 L94,118 L146,98 L198,112 L252,92 L306,114 L354,96 L400,106';
  const areaD = `${pathD} L400,180 L0,180 Z`;
  const titleText = escapeHtml(item?.ticker || item?.category || 'CHART');
  const subText = escapeHtml(`${item?.category || 'Mapping'} • Analisa Teks`);

  return `
    <div class="mi-tv-placeholder ${extraClass}" aria-hidden="true">
      <svg class="mi-tv-placeholder-svg" viewBox="0 0 400 180" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${fillId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${stroke}" stop-opacity="0.28"></stop>
            <stop offset="100%" stop-color="${stroke}" stop-opacity="0.0"></stop>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#${fillId})"></path>
        <path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"></path>
      </svg>
      <span class="mi-tv-placeholder-label">${titleText}</span>
      <span class="mi-tv-placeholder-sub">${subText}</span>
    </div>
  `;
}

// ========================================================
// Markdown Excerpt & Rich Article Renderer (Anti-XSS)
// ========================================================
function toPlainExcerpt(raw) {
  let s = stripColorTags(String(raw || ''), { ignoreInlineCode: true });
  // Hapus tautan markdown, sisakan label
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1');
  // Hapus sintaks markdown umum
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/~~([^~]+)~~/g, '$1');
  s = s.replace(/`([^`]+)`/g, '$1');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1$2');
  s = s.replace(/^\s*>\s*/gm, '');
  s = s.replace(/^\s*[-*]\s+/gm, '• ');
  // Rapikan baris kosong berlebih
  s = s.replace(/\r?\n[ \t]*\r?\n+/g, '\n').trim();
  return s;
}

function renderRichMarkdown(raw) {
  const escaped = escapeHtml(String(raw || '')).replace(/[\u0000\u0001]/g, '');

  const stripLeadingPrefix = (str, prefixRe) => {
    const leadMatch = str.match(/^(?:\u0001C(?:bull|bear|neut)\u0001)+/);
    const lead = leadMatch ? leadMatch[0] : '';
    const rest = str.slice(lead.length);
    return prefixRe.test(rest) ? `${lead}${rest.replace(prefixRe, '')}` : str;
  };

  const formatInline = (line) => {
    const tokens = [];
    const stash = (html) => {
      const idx = tokens.push(html) - 1;
      return `\u0000T${idx}\u0000`;
    };

    let out = line;

    // Amankan markdown link lebih dulu agar tidak terbentur auto-link URL
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, text, url) => {
      const safe = safeHref(url);
      return safe
        ? stash(`<a href="${safe}" target="_blank" rel="noopener noreferrer">${text}</a>`)
        : text;
    });

    // Amankan inline code
    out = out.replace(/`([^`]+)`/g, (_m, code) => stash(`<code>${code}</code>`));

    // Auto-link URL polos (hanya http/https; jangan telan sentinel kontrol)
    out = out.replace(/https?:\/\/[^\s<)\u0000\u0001]+/g, (url) => {
      const safe = safeHref(url);
      if (!safe) return url;
      const cleanLabel = url.length > 48 ? `${url.slice(0, 45)}…` : url;
      return stash(`<a href="${safe}" target="_blank" rel="noopener noreferrer">${cleanLabel}</a>`);
    });

    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
    // Cashtag highlight ($XAUUSD, $BBCA)
    out = out.replace(/(^|[\s(\u0001])\$([A-Z]{2,10}(?:\/[A-Z]{2,5})?)\b/g, '$1<span class="mi-cashtag">$$$2</span>');

    out = out.replace(/\u0000T(\d+)\u0000/g, (_m, idx) => tokens[Number(idx)] || '');
    return restoreColorTokens(out);
  };

  const lines = tokenizeColorLines(escaped);
  let html = '';
  let listMode = null;

  const closeList = () => {
    if (listMode) {
      html += listMode === 'ul' ? '</ul>' : '</ol>';
      listMode = null;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const plainTrimmed = stripColorSentinels(trimmed).trim();
    if (!plainTrimmed) {
      closeList();
      continue;
    }
    if (plainTrimmed.startsWith('&gt; ')) {
      closeList();
      html += `<blockquote>${formatInline(stripLeadingPrefix(trimmed, /^&gt;\s+/))}</blockquote>`;
    } else if (/^[-*]\s+/.test(plainTrimmed)) {
      if (listMode !== 'ul') {
        closeList();
        html += '<ul>';
        listMode = 'ul';
      }
      html += `<li>${formatInline(stripLeadingPrefix(trimmed, /^[-*]\s+/))}</li>`;
    } else if (/^\d+\.\s+/.test(plainTrimmed)) {
      if (listMode !== 'ol') {
        closeList();
        html += '<ol>';
        listMode = 'ol';
      }
      html += `<li>${formatInline(stripLeadingPrefix(trimmed, /^\d+\.\s+/))}</li>`;
    } else {
      closeList();
      if (/^(?:TP\s*\d*|Take\s*Profit(?:\s*\d+)?)\s*[:\-]\s*/i.test(plainTrimmed)) {
        html += `<p class="mi-desc-level-line is-tp">${formatInline(trimmed)}</p>`;
      } else if (/^(?:SL|Stop\s*Loss)\s*[:\-]\s*/i.test(plainTrimmed)) {
        html += `<p class="mi-desc-level-line is-sl">${formatInline(trimmed)}</p>`;
      } else if (/^(?:Entry|Area\s*Entry|Buy\s*\d*|Sell\s*\d*)\s*[:\-]\s*/i.test(plainTrimmed)) {
        html += `<p class="mi-desc-level-line">${formatInline(trimmed)}</p>`;
      } else {
        html += `<p>${formatInline(trimmed)}</p>`;
      }
    }
  }
  closeList();
  return html;
}

// ========================================================
// Level & Risk/Reward Helpers
// ========================================================
function computeLevelMetrics(item) {
  const entryNum = parsePrice(item?.entry);
  const tpNum = parsePrice(item?.tp);
  const slNum = parsePrice(item?.sl);
  const tpPct = Number.isFinite(entryNum) && Number.isFinite(tpNum) ? calcPct(entryNum, tpNum) : '';
  const slPct = Number.isFinite(entryNum) && Number.isFinite(slNum) ? calcPct(entryNum, slNum) : '';
  const rr = calcRR(entryNum, tpNum, slNum);
  return { tpPct, slPct, rr };
}

function buildIdeaShareUrl(ideaId) {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('idea', ideaId);
  return url.toString();
}

function buildIdeaSummaryText(item) {
  const lines = [];
  const sm = getStatusMeta(item.status);
  const head = [item.category, item.ticker, item.bias, sm.shortLabel].filter(Boolean).join(' • ');
  lines.push(`📊 ${item.title}`);
  if (head) lines.push(head);
  if (item.entry || item.tp || item.sl) {
    const lvls = [];
    if (item.entry) lvls.push(`Entry: ${item.entry}`);
    if (item.tp) lvls.push(`TP: ${item.tp}`);
    if (item.sl) lvls.push(`SL: ${item.sl}`);
    const { rr } = computeLevelMetrics(item);
    if (rr) lvls.push(rr);
    lines.push(lvls.join(' | '));
  }
  if (sm.key !== 'active') {
    const resParts = [`Status: ${sm.shortLabel}`];
    if (item.outcomePrice) resParts.push(`Harga kena: ${item.outcomePrice}`);
    lines.push(resParts.join(' | '));
    if (item.outcomeNote) lines.push(`Evaluasi: ${item.outcomeNote.trim()}`);
  }
  const excerpt = toPlainExcerpt(item.description);
  if (excerpt) {
    lines.push('');
    lines.push(excerpt.length > 320 ? `${excerpt.slice(0, 317)}…` : excerpt);
  }
  lines.push('');
  lines.push(buildIdeaShareUrl(item.id));
  return lines.join('\n');
}

// ========================================================
// Filtering, Sorting & Related Publications
// ========================================================
function getCategoryScopedIdeas() {
  return state.ideas.filter((item) => {
    if (state.category === 'Saved') return state.bookmarks.has(item.id);
    if (state.category !== 'All' && item.category !== state.category) return false;
    return true;
  });
}

function getFilteredIdeas() {
  const q = state.search.trim().toLowerCase();
  const base = getCategoryScopedIdeas().filter((item) => {
    const itemStatus = normalizeIdeaStatus(item.status);
    if (state.status !== 'All' && itemStatus !== state.status) return false;
    if (state.bias !== 'All' && item.bias !== state.bias) return false;
    if (q) {
      const hay = `${item.title} ${item.ticker} ${item.category} ${item.bias} ${itemStatus} ${item.outcomeNote || ''} ${stripColorTags(item.description, { ignoreInlineCode: true })}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  base.sort((a, b) => {
    if (state.sort === 'updated') {
      return Number(b.updatedAtMs || b.createdAtMs || 0) - Number(a.updatedAtMs || a.createdAtMs || 0);
    }
    return Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0);
  });
  return base;
}

function getRelatedIdeas(current, limit = 4) {
  const curTicker = String(current.ticker || '').toUpperCase();
  const others = state.ideas.filter((x) => x.id !== current.id);
  const scored = others.map((x) => {
    let score = 0;
    if (curTicker && String(x.ticker || '').toUpperCase() === curTicker) score += 10;
    if (x.category === current.category) score += 4;
    if (x.bias === current.bias) score += 1;
    return { item: x, score, ts: Number(x.updatedAtMs || x.createdAtMs || 0) };
  });
  scored.sort((a, b) => b.score - a.score || b.ts - a.ts);
  return scored.slice(0, limit).map((x) => x.item);
}

// ========================================================
// URL Routing (Feed <-> Publication Detail View)
// ========================================================
function syncUrl({ ideaId = '', category = state.category, replace = false } = {}) {
  const url = new URL(window.location.href);
  url.search = '';
  if (ideaId) {
    url.searchParams.set('idea', ideaId);
  } else if (category && category !== 'All' && category !== 'Saved') {
    url.searchParams.set('cat', category);
  }
  const method = replace ? 'replaceState' : 'pushState';
  window.history[method]({ ideaId, category }, '', url.toString());
}

function openIdeaDetail(ideaId, { pushHistory = true } = {}) {
  if (!ideaId) return;
  if (!state.activeIdeaId) {
    state.savedScrollY = window.scrollY;
  }
  state.activeIdeaId = ideaId;
  state.highlightId = ideaId;
  if (pushHistory) {
    syncUrl({ ideaId, replace: false });
  }
  renderView();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function closeIdeaDetail({ pushHistory = true } = {}) {
  state.activeIdeaId = '';
  if (pushHistory) {
    syncUrl({ ideaId: '', category: state.category, replace: false });
  }
  renderView();
  window.scrollTo({ top: state.savedScrollY || 0, behavior: 'auto' });
}

function syncFilterControlsUI() {
  dom.chips.forEach((btn) => {
    const active = (btn.dataset.cat || 'All') === state.category;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  if (dom.statusSelect) dom.statusSelect.value = state.status;
  if (dom.biasSelect) dom.biasSelect.value = state.bias;
  if (dom.sortSelect) dom.sortSelect.value = state.sort;
  if (dom.searchInput && dom.searchInput.value !== state.search) {
    dom.searchInput.value = state.search;
  }
  if (dom.searchClearBtn) dom.searchClearBtn.hidden = !state.search;
  syncSavedCountBadge();
}

// ========================================================
// Renderers: Skeleton, Bias Summary, Feed & Detail View
// ========================================================
function renderSkeletonCards(count = 6) {
  return Array.from({ length: count }, () => `
    <div class="mi-skeleton-card" aria-hidden="true">
      <div class="mi-skel mi-skel--title"></div>
      <div class="mi-skel mi-skel--line"></div>
      <div class="mi-skel mi-skel--line short"></div>
      <div class="mi-skel mi-skel--media"></div>
      <div class="mi-skel mi-skel--foot"></div>
    </div>
  `).join('');
}

function renderOutcomeStats() {
  if (!dom.outcomeStats) return;
  const scoped = getCategoryScopedIdeas();
  if (!state.loaded || scoped.length === 0) {
    dom.outcomeStats.innerHTML = '';
    return;
  }
  let tp = 0;
  let sl = 0;
  let be = 0;
  for (const it of scoped) {
    const st = normalizeIdeaStatus(it.status);
    if (st === 'Target Hit') tp++;
    else if (st === 'Stoploss Hit') sl++;
    else if (st === 'BE') be++;
  }
  const decided = tp + sl;
  if (decided === 0 && be === 0) {
    dom.outcomeStats.innerHTML = '';
    return;
  }
  const parts = [];
  if (tp > 0) {
    parts.push(`<button type="button" class="mi-outcome-pill is-tp${state.status === 'Target Hit' ? ' is-active' : ''}" data-status-pill="Target Hit" title="Filter Target Hit">TP ${tp}</button>`);
  }
  if (sl > 0) {
    parts.push(`<button type="button" class="mi-outcome-pill is-sl${state.status === 'Stoploss Hit' ? ' is-active' : ''}" data-status-pill="Stoploss Hit" title="Filter Stoploss Hit">SL ${sl}</button>`);
  }
  if (be > 0) {
    parts.push(`<button type="button" class="mi-outcome-pill is-be${state.status === 'BE' ? ' is-active' : ''}" data-status-pill="BE" title="Filter Breakeven">BE ${be}</button>`);
  }
  if (decided > 0) {
    const wr = ((tp / decided) * 100).toFixed(1).replace(/\.0$/, '');
    parts.push(`<span class="mi-outcome-wr" title="Winrate dihitung dari TP / (TP + SL)">WR ${wr}%</span>`);
  }
  dom.outcomeStats.innerHTML = parts.join('');
}

function renderBiasStats() {
  if (!dom.biasStats) return;
  const scoped = getCategoryScopedIdeas();
  if (!state.loaded || scoped.length === 0) {
    dom.biasStats.innerHTML = '';
    return;
  }
  let bull = 0;
  let bear = 0;
  let neut = 0;
  for (const it of scoped) {
    if (it.bias === 'Bullish') bull++;
    else if (it.bias === 'Bearish') bear++;
    else neut++;
  }
  const pills = [
    { key: 'Bullish', cls: 'is-bull', label: 'Bullish', count: bull },
    { key: 'Bearish', cls: 'is-bear', label: 'Bearish', count: bear },
    { key: 'Neutral', cls: 'is-neut', label: 'Neutral', count: neut }
  ].filter((p) => p.count > 0);

  dom.biasStats.innerHTML = pills.map((p) => {
    const active = state.bias === p.key ? ' is-active' : '';
    return `<button type="button" class="mi-stat-pill ${p.cls}${active}" data-bias-pill="${p.key}" title="Filter ${p.label}">${p.label} ${p.count}</button>`;
  }).join('');
}

function renderFeed() {
  if (!dom.feed) return;
  syncFilterControlsUI();
  renderOutcomeStats();
  renderBiasStats();

  if (!state.loaded && !state.loadError && isGlobalFirebaseConfigured()) {
    if (dom.countText) dom.countText.textContent = 'Memuat...';
    dom.feed.innerHTML = renderSkeletonCards(6);
    return;
  }

  const rows = getFilteredIdeas();
  if (dom.countText) dom.countText.textContent = `${rows.length} Ide`;

  if (rows.length === 0) {
    const hasFilter = state.category !== 'All' || state.status !== 'All' || state.bias !== 'All' || state.search.trim() !== '';
    const emptyTitle = state.category === 'Saved'
      ? 'Belum ada ide tersimpan'
      : hasFilter
        ? 'Tidak ada ide yang cocok'
        : 'Belum ada Mapping Idea';
    const emptyMsg = state.category === 'Saved'
      ? 'Klik ikon bookmark pada kartu ide untuk menyimpannya di perangkat ini.'
      : hasFilter
        ? 'Coba ubah kata kunci pencarian, kategori, atau filter bias.'
        : 'Pantau kembali nanti untuk update analisa IDX, Crypto, Forex, dan Komoditas.';
    dom.feed.innerHTML = `
      <div class="mi-empty">
        <div class="mi-empty-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 3v18h18"></path>
            <path d="m19 9-5 5-4-4-3 3"></path>
          </svg>
        </div>
        <strong>${escapeHtml(emptyTitle)}</strong>
        <span>${escapeHtml(emptyMsg)}</span>
        ${hasFilter ? '<button type="button" class="mi-reset-btn" data-reset-filters>Reset Semua Filter</button>' : ''}
      </div>
    `;
    return;
  }

  dom.feed.innerHTML = rows.map((item) => {
    const bm = getBiasMeta(item.bias);
    const sm = getStatusMeta(item.status);
    const timeMeta = getEffectiveTimeMeta(item);
    const excerpt = toPlainExcerpt(item.description);
    const isBookmarked = state.bookmarks.has(item.id);
    const detailHref = `?idea=${encodeURIComponent(item.id)}`;
    const hlClass = state.highlightId === item.id ? ' is-highlighted' : '';
    const pendingAlert = null;
    const alertCls = '';
    const hasLevels = Boolean(item.entry || item.tp || item.sl || (sm.key !== 'active' && item.outcomePrice));
    const { rr } = hasLevels ? computeLevelMetrics(item) : { rr: '' };
    const hitChipHtml = sm.key !== 'active' && item.outcomePrice
      ? `<span class="mi-tv-hit-chip is-${sm.key}">Kena ${escapeHtml(item.outcomePrice)}</span>`
      : '';

    const levelsHtml = hasLevels ? `
      <div class="mi-tv-levels">
        <div class="mi-tv-level-items">
          ${item.entry ? `<span class="mi-tv-lvl"><small>Entry</small>${escapeHtml(item.entry)}</span>` : ''}
          ${item.tp ? `<span class="mi-tv-lvl is-tp"><small>TP</small>${escapeHtml(item.tp)}</span>` : ''}
          ${item.sl ? `<span class="mi-tv-lvl is-sl"><small>SL</small>${escapeHtml(item.sl)}</span>` : ''}
        </div>
        <div class="mi-tv-levels-right">
          ${hitChipHtml}
          ${rr ? `<span class="mi-tv-rr">${escapeHtml(rr)}</span>` : ''}
        </div>
      </div>
    ` : '';

    const mediaInner = item.imageDataUrl
      ? `<img class="mi-tv-preview-img" src="${escapeHtml(item.imageDataUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" /><span class="mi-tv-preview-scrim" aria-hidden="true"></span>`
      : renderChartPlaceholderHtml(item);

    const zoomBtnHtml = item.imageDataUrl ? `
      <button type="button" class="mi-preview-zoom-btn" data-zoom-id="${escapeHtml(item.id)}" title="Perbesar chart" aria-label="Perbesar chart ${escapeHtml(item.title)}">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="15 3 21 3 21 9"></polyline>
          <polyline points="9 21 3 21 3 15"></polyline>
          <line x1="21" y1="3" x2="14" y2="10"></line>
          <line x1="3" y1="21" x2="10" y2="14"></line>
        </svg>
      </button>
    ` : '';

    return `
      <article class="mi-tv-card${hlClass}${alertCls}" data-idea-id="${escapeHtml(item.id)}">
        <div class="mi-tv-text">
          <a href="${detailHref}" class="mi-tv-title-link" data-open-id="${escapeHtml(item.id)}">
            <h3 class="mi-tv-title">${escapeHtml(item.title)}</h3>
          </a>
          <a href="${detailHref}" class="mi-tv-excerpt-link" data-open-id="${escapeHtml(item.id)}" tabindex="-1">
            ${escapeHtml(excerpt)}
          </a>
        </div>

        <div class="mi-tv-media-group">
          <div class="mi-tv-preview">
            <a href="${detailHref}" class="mi-tv-preview-link" data-open-id="${escapeHtml(item.id)}" aria-label="Buka analisa ${escapeHtml(item.title)}">
              ${mediaInner}
            </a>
            <div class="mi-tv-corner-tl">
              ${renderStatusBadgeHtml(item.status, { compact: true, autoTrack: Boolean(item.autoTrack) })}
              ${pendingAlert ? `<span class="mi-card-alert-pill" title="Terindikasi hit TP/SL — perlu konfirmasi Admin">Cek Hit</span>` : ''}
            </div>
            <div class="mi-tv-corner-tr">
              ${zoomBtnHtml}
              <span class="mi-preview-cat-pill${item.category === 'IDX' ? ' is-idx' : ''}">${escapeHtml(item.category)}</span>
            </div>
            <div class="mi-tv-corner-bl">
              ${renderSymbolBadgeHtml(item)}
              <span class="mi-strategy-pill is-${bm.key}" title="${escapeHtml(bm.shortLabel)}" aria-label="${escapeHtml(bm.shortLabel)}">${bm.iconSvg}</span>
              ${item.ticker ? `<span class="mi-preview-ticker-pill">${escapeHtml(item.ticker)}</span>` : ''}
            </div>
          </div>

          ${levelsHtml}

          <div class="mi-tv-foot">
            <div class="mi-tv-author-wrap">
              <span class="mi-tv-author">oleh Folk Trader</span>
              <time class="mi-tv-time" datetime="${new Date(timeMeta.ts).toISOString()}" title="${escapeHtml(timeMeta.exactWib)}">${escapeHtml(timeMeta.relative)}</time>
            </div>
            <div class="mi-tv-card-btns">
              <button type="button" class="mi-icon-action${isBookmarked ? ' is-bookmarked' : ''}" data-bookmark-id="${escapeHtml(item.id)}" title="${isBookmarked ? 'Hapus dari Tersimpan' : 'Simpan ide'}" aria-label="${isBookmarked ? 'Hapus dari Tersimpan' : 'Simpan ide'}" aria-pressed="${isBookmarked ? 'true' : 'false'}">
                <svg class="mi-bm-hollow" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
                </svg>
                <svg class="mi-bm-filled" viewBox="0 0 24 24" width="17" height="17" fill="currentColor" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
                </svg>
              </button>
              <button type="button" class="mi-icon-action" data-copy-id="${escapeHtml(item.id)}" title="Salin tautan ide" aria-label="Salin tautan ide">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
                </svg>
              </button>
            </div>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function renderDetailView() {
  if (!dom.detailContent) return;
  const item = state.ideas.find((x) => x.id === state.activeIdeaId);

  if (!state.loaded && !state.loadError && isGlobalFirebaseConfigured()) {
    unmountIdeaUpdates();
    dom.detailContent.innerHTML = `
      <div class="mi-skel mi-skel--title" style="max-width:60%;height:28px;"></div>
      <div class="mi-skel mi-skel--media" style="max-height:420px;"></div>
      <div class="mi-skel mi-skel--line"></div>
      <div class="mi-skel mi-skel--line short"></div>
    `;
    return;
  }

  if (!item) {
    unmountIdeaUpdates();
    dom.detailContent.innerHTML = `
      <div class="mi-detail-empty">
        <strong>Publikasi tidak ditemukan</strong>
        <span>Ide ini mungkin telah dihapus atau tautan tidak lagi valid.</span>
        <button type="button" class="mi-reset-btn" data-back-feed>Lihat Semua Mapping Idea</button>
      </div>
    `;
    if (dom.detailTopBookmarkBtn) dom.detailTopBookmarkBtn.hidden = true;
    if (dom.detailTopCopyBtn) dom.detailTopCopyBtn.hidden = true;
    return;
  }

  const isBookmarked = state.bookmarks.has(item.id);
  if (dom.detailTopBookmarkBtn) {
    dom.detailTopBookmarkBtn.hidden = false;
    dom.detailTopBookmarkBtn.classList.toggle('is-bookmarked', isBookmarked);
    dom.detailTopBookmarkBtn.setAttribute('aria-pressed', isBookmarked ? 'true' : 'false');
    dom.detailTopBookmarkBtn.title = isBookmarked ? 'Hapus dari Tersimpan' : 'Simpan ide';
  }
  if (dom.detailTopCopyBtn) dom.detailTopCopyBtn.hidden = false;

  const bm = getBiasMeta(item.bias);
  const sm = getStatusMeta(item.status);
  const timeMeta = getEffectiveTimeMeta(item);
  const updated = isIdeaUpdated(item);
  const hasLevels = Boolean(item.entry || item.tp || item.sl);
  const { tpPct, slPct, rr } = hasLevels ? computeLevelMetrics(item) : { tpPct: '', slPct: '', rr: '' };
  const related = getRelatedIdeas(item, 4);

  const planHtml = hasLevels ? `
    <div class="mi-plan-card" aria-label="Level Trading">
      ${item.entry ? `<div class="mi-plan-item is-entry"><span class="mi-plan-lbl">Entry</span><span class="mi-plan-val">${escapeHtml(item.entry)}</span><span class="mi-plan-sub">Area masuk</span></div>` : ''}
      ${item.tp ? `<div class="mi-plan-item is-tp"><span class="mi-plan-lbl">Take Profit</span><span class="mi-plan-val">${escapeHtml(item.tp)}</span>${tpPct ? `<span class="mi-plan-sub">${escapeHtml(tpPct)} dari Entry</span>` : ''}</div>` : ''}
      ${item.sl ? `<div class="mi-plan-item is-sl"><span class="mi-plan-lbl">Stop Loss</span><span class="mi-plan-val">${escapeHtml(item.sl)}</span>${slPct ? `<span class="mi-plan-sub">${escapeHtml(slPct)} dari Entry</span>` : ''}</div>` : ''}
      ${rr ? `<div class="mi-plan-item is-rr"><span class="mi-plan-lbl">Risk : Reward</span><span class="mi-plan-val">${escapeHtml(rr.replace(/^R:R\s*/i, ''))}</span><span class="mi-plan-sub">Rasio estimasi</span></div>` : ''}
    </div>
  ` : '';

  const mediaStageHtml = item.imageDataUrl
    ? `<div class="mi-detail-chart-stage" data-detail-zoom title="Klik untuk memperbesar chart">
         <img src="${escapeHtml(item.imageDataUrl)}" alt="${escapeHtml(item.title)}" />
       </div>`
    : `<div class="mi-detail-chart-stage mi-detail-noimg">
         ${renderChartPlaceholderHtml(item)}
       </div>`;

  const outcomeNodeHtml = sm.key !== 'active' ? `
    <div class="mi-tl-item">
      <div class="mi-tl-rail"><span class="mi-tl-dot is-${sm.key}" aria-hidden="true"></span></div>
      <div class="mi-tl-body">
        <div class="mi-tl-head">
          <span class="mi-tl-label is-${sm.key}">Hasil: ${escapeHtml(sm.shortLabel)}</span>
          <span class="mi-tl-source-pill">${item.outcomeSource === 'auto_confirmed' ? 'Auto • Dikonfirmasi' : 'Manual'}</span>
          ${item.closedAtMs ? `<time class="mi-tl-time" datetime="${new Date(Number(item.closedAtMs)).toISOString()}" title="${escapeHtml(formatWibDateTime(item.closedAtMs))}">${escapeHtml(formatWibDateTime(item.closedAtMs))}</time>` : ''}
        </div>
        <div class="mi-tl-outcome-card is-${sm.key}">
          ${item.outcomePrice ? `<div class="mi-tl-outcome-price">Harga kena: <strong>${escapeHtml(item.outcomePrice)}</strong></div>` : ''}
          ${item.outcomeNote ? `<div class="mi-tl-outcome-note">${escapeHtml(item.outcomeNote).replace(/\n/g, '<br />')}</div>` : (!item.outcomePrice ? `<div class="mi-tl-outcome-note">Status ditandai sebagai ${escapeHtml(sm.shortLabel)} oleh Folk Trader.</div>` : '')}
        </div>
      </div>
    </div>
  ` : '';

  const updateNodeHtml = updated ? `
    <div class="mi-tl-item">
      <div class="mi-tl-rail"><span class="mi-tl-dot is-update" aria-hidden="true"></span></div>
      <div class="mi-tl-body">
        <div class="mi-tl-head">
          <span class="mi-tl-label is-update">Diperbarui</span>
          <time class="mi-tl-time" datetime="${new Date(Number(item.updatedAtMs)).toISOString()}" title="${escapeHtml(formatWibDateTime(item.updatedAtMs))}">
            ${escapeHtml(formatRelativeTimeId(item.updatedAtMs))} · ${escapeHtml(formatWibDateTime(item.updatedAtMs))}
          </time>
        </div>
        <div class="mi-tl-update-note">Publikasi dan chart di atas terakhir diperbarui oleh Folk Trader pada ${escapeHtml(formatWibDateTime(item.updatedAtMs))}.</div>
      </div>
    </div>
  ` : '';

  const tags = [
    { label: item.category, filterType: 'cat', filterVal: item.category },
    { label: bm.label, filterType: 'bias', filterVal: item.bias },
    { label: sm.shortLabel, filterType: 'status', filterVal: sm.value }
  ];
  if (item.ticker) tags.push({ label: `$${item.ticker}`, filterType: 'search', filterVal: item.ticker });
  if (hasLevels) tags.push({ label: 'Rencana Entry / TP / SL', filterType: 'none', filterVal: '' });

  const relatedHtml = related.length > 0 ? `
    <section class="mi-side-card" aria-label="Publikasi terkait">
      <h2 class="mi-side-heading">Publikasi terkait</h2>
      <div class="mi-related-list">
        ${related.map((r) => {
          const rbm = getBiasMeta(r.bias);
          const rTime = getEffectiveTimeMeta(r);
          return `
            <button type="button" class="mi-related-item" data-open-related="${escapeHtml(r.id)}">
              <span class="mi-related-title">${escapeHtml(r.title)}</span>
              <span class="mi-related-meta">
                <span class="mi-related-bias-dot is-${rbm.key}" aria-hidden="true"></span>
                <span>${escapeHtml(r.ticker || r.category)}</span>
                ${normalizeIdeaStatus(r.status) !== 'Active' ? `<span>·</span><span class="mi-related-status is-${getStatusMeta(r.status).key}">${escapeHtml(getStatusMeta(r.status).badgeText)}</span>` : ''}
                <span>·</span>
                <span>${escapeHtml(rTime.shortRelative)}</span>
              </span>
            </button>
          `;
        }).join('')}
      </div>
    </section>
  ` : '';

  const canShare = typeof navigator.share === 'function';

  dom.detailContent.innerHTML = `
    <header class="mi-detail-header">
      <div class="mi-detail-meta">
        <span class="mi-detail-instrument">
          ${renderSymbolBadgeHtml(item, 'mi-symbol-badge--md')}
          <span>${escapeHtml(item.ticker || item.category)}</span>
        </span>
        <span class="mi-detail-cat-label${item.category === 'IDX' ? ' is-idx' : ''}">${escapeHtml(item.category)}</span>
        <span class="mi-bias-badge is-${bm.key}">${bm.iconSvg}<span>${escapeHtml(bm.shortLabel)}</span></span>
        ${renderStatusBadgeHtml(item.status)}
        ${sm.key === 'active' && item.autoTrack ? `<span class="mi-auto-indicator" title="${escapeHtml(item.yahooSymbol ? `Auto-cek aktif (${item.yahooSymbol})` : 'Auto-cek harga aktif')}">Auto-cek aktif${item.yahooSymbol ? ` · ${escapeHtml(item.yahooSymbol)}` : ''}</span>` : ''}
        <time class="mi-detail-time" datetime="${new Date(timeMeta.ts).toISOString()}" title="${escapeHtml(timeMeta.exactWib)}">${escapeHtml(timeMeta.relative)}</time>
      </div>
      <h1 class="mi-detail-title">${escapeHtml(item.title)}</h1>
    </header>

    <div class="mi-detail-media">
      <div class="mi-detail-chart-bar">
        <div class="mi-detail-chart-legend">
          ${renderSymbolBadgeHtml(item, 'mi-symbol-badge--sm')}
          <span>${escapeHtml(item.ticker || item.category)}</span>
          <span class="muted">• ${escapeHtml(item.category)} • ${escapeHtml(bm.label)}</span>
        </div>
        ${item.imageDataUrl ? `
          <button type="button" class="mi-detail-chart-zoom-btn" data-detail-zoom>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="15 3 21 3 21 9"></polyline>
              <polyline points="9 21 3 21 3 15"></polyline>
              <line x1="21" y1="3" x2="14" y2="10"></line>
              <line x1="3" y1="21" x2="10" y2="14"></line>
            </svg>
            <span>Perbesar Chart</span>
          </button>
        ` : ''}
      </div>
      ${mediaStageHtml}
    </div>

    <div class="mi-detail-actions">
      <button type="button" class="mi-detail-action-btn${isBookmarked ? ' is-bookmarked' : ''}" data-detail-bookmark aria-pressed="${isBookmarked ? 'true' : 'false'}">
        <svg class="mi-bm-hollow" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
        </svg>
        <svg class="mi-bm-filled" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
        </svg>
        <span>${isBookmarked ? 'Tersimpan' : 'Simpan'}</span>
      </button>
      <button type="button" class="mi-detail-action-btn" data-detail-copy-link>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
        </svg>
        <span>Salin Tautan</span>
      </button>
      <button type="button" class="mi-detail-action-btn" data-detail-copy-summary>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect>
          <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path>
        </svg>
        <span>Salin Ringkasan</span>
      </button>
      ${canShare ? `
        <button type="button" class="mi-detail-action-btn" data-detail-share>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="18" cy="5" r="3"></circle>
            <circle cx="6" cy="12" r="3"></circle>
            <circle cx="18" cy="19" r="3"></circle>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
          </svg>
          <span>Bagikan</span>
        </button>
      ` : ''}
    </div>

    <div class="mi-detail-grid">
      <div class="mi-detail-main">
        ${planHtml}
        <div class="mi-timeline" aria-label="Riwayat analisa">
          <div class="mi-tl-item">
            <div class="mi-tl-rail"><span class="mi-tl-dot" aria-hidden="true"></span></div>
            <div class="mi-tl-body">
              <div class="mi-tl-head">
                <span class="mi-tl-label">Analisa Utama</span>
                <time class="mi-tl-time" datetime="${new Date(Number(item.createdAtMs)).toISOString()}" title="${escapeHtml(formatWibDateTime(item.createdAtMs))}">
                  ${escapeHtml(formatWibDateTime(item.createdAtMs))}
                </time>
              </div>
              <div class="mi-article-body">${renderRichMarkdown(item.description)}</div>
            </div>
          </div>
          ${outcomeNodeHtml}
          ${updateNodeHtml}
        </div>
      </div>

      <aside class="mi-detail-sidebar" aria-label="Informasi publikasi">
        <section class="mi-side-card">
          <div class="mi-author-row">
            <img src="./assets/logo.png" alt="Folk Trader" class="mi-author-avatar" width="40" height="40" />
            <div class="mi-author-info">
              <span class="mi-author-name">
                Folk Trader
                <svg class="mi-verified-icon" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-label="Resmi">
                  <path d="M12 2l2.39 1.69 2.91-.3 1.04 2.74 2.66 1.24-.42 2.9 1.38 2.59-1.89 2.24-.22 2.92-2.85.69-1.69 2.39-2.91-.78-2.91.78-1.69-2.39-2.85-.69-.22-2.92-1.89-2.24 1.38-2.59-.42-2.9 2.66-1.24 1.04-2.74 2.91.3L12 2zm-1.15 13.78l5.55-5.56-1.41-1.41-4.14 4.14-2.12-2.12-1.41 1.41 3.53 3.54z"></path>
                </svg>
              </span>
              <span class="mi-author-role">Publikasi Mapping Idea Resmi</span>
            </div>
          </div>
          <hr class="mi-author-divider" />
          <p class="mi-author-bio">Pemetaan struktur harga, zona penting, dan skenario trading harian untuk IDX, Crypto, Forex, serta Komoditas.</p>
          <div class="mi-author-links">
            <a href="./" class="mi-author-cta">Sinyal Saham</a>
            <a href="./kalkulator" class="mi-author-cta">Kalkulator</a>
          </div>
        </section>

        <section class="mi-side-card" aria-label="Tag publikasi">
          <h2 class="mi-side-heading">Tag</h2>
          <div class="mi-tags-wrap">
            ${tags.map((t) => t.filterType === 'none'
              ? `<span class="mi-tag-btn" style="cursor:default;">${escapeHtml(t.label)}</span>`
              : `<button type="button" class="mi-tag-btn" data-tag-type="${t.filterType}" data-tag-val="${escapeHtml(t.filterVal)}">${escapeHtml(t.label)}</button>`
            ).join('')}
          </div>
        </section>

        ${relatedHtml}

        <div class="mi-disclaimer-card">
          <h3>Disclaimer</h3>
          <p>Informasi dan publikasi di halaman ini disusun untuk tujuan edukasi serta pemetaan teknikal, bukan saran atau rekomendasi investasi. Selalu sesuaikan risiko dan lakukan analisa mandiri sebelum mengambil keputusan transaksi.</p>
        </div>
      </aside>
    </div>
  `;

  // Update lanjutan bergambar di timeline
  mountIdeaUpdates(dom.detailContent.querySelector('.mi-timeline'), item.id, { zoom: openLightbox });
}

function renderView() {
  const isDetail = Boolean(state.activeIdeaId);
  if (dom.feedView) dom.feedView.hidden = isDetail;
  if (dom.detailView) dom.detailView.hidden = !isDetail;
  if (isDetail) {
    renderDetailView();
    const cur = state.ideas.find((x) => x.id === state.activeIdeaId);
    document.title = cur ? `${cur.title} — Mapping Idea Folk Trader` : 'Mapping Idea — Folk Trader';
  } else {
    unmountIdeaUpdates();
    document.title = 'Mapping Idea — Folk Trader';
    renderFeed();
  }
  syncStickyOffset();
}

// ========================================================
// Lightbox Interactive Zoom Viewer
// ========================================================
function setLightboxZoom(zoomed) {
  state.lightboxZoomed = Boolean(zoomed);
  dom.lightboxStage?.classList.toggle('is-zoomed', state.lightboxZoomed);
  if (dom.lightboxZoomBtn) {
    dom.lightboxZoomBtn.setAttribute('aria-pressed', state.lightboxZoomed ? 'true' : 'false');
  }
  if (dom.lightboxZoomLabel) {
    dom.lightboxZoomLabel.textContent = state.lightboxZoomed ? 'Perkecil' : 'Zoom 2×';
  }
}

function syncModalOpenClass() {
  const anyOpen = Boolean(
    dom.lightboxModal?.classList.contains('open') ||
    isDisclaimerOpen()
  );
  document.body.classList.toggle('modal-open', anyOpen);
}

function openLightbox(src, caption = '', triggerEl = null) {
  if (!dom.lightboxModal || !dom.lightboxImg) return;
  state.lastTriggerEl = triggerEl || document.activeElement;
  dom.lightboxImg.src = src;
  if (dom.lightboxCap) dom.lightboxCap.textContent = caption || 'Chart';
  setLightboxZoom(false);
  dom.lightboxModal.hidden = false;
  dom.lightboxModal.classList.add('open');
  syncModalOpenClass();
  dom.lightboxCloseBtn?.focus();
}

function closeLightbox() {
  if (!dom.lightboxModal) return;
  dom.lightboxModal.classList.remove('open');
  dom.lightboxModal.hidden = true;
  dom.lightboxImg?.removeAttribute('src');
  setLightboxZoom(false);
  syncModalOpenClass();
  if (state.lastTriggerEl && typeof state.lastTriggerEl.focus === 'function') {
    state.lastTriggerEl.focus();
  }
  state.lastTriggerEl = null;
}

// ========================================================
// Actions: Bookmark, Copy, Share
// ========================================================
function toggleBookmark(ideaId) {
  if (!ideaId) return;
  if (state.bookmarks.has(ideaId)) {
    state.bookmarks.delete(ideaId);
    showToast('Dihapus dari Tersimpan');
  } else {
    state.bookmarks.add(ideaId);
    showToast('Disimpan ke Tersimpan');
  }
  saveBookmarks();
  syncSavedCountBadge();
  renderView();
}

function fallbackCopyText(text) {
  let ta = null;
  try {
    ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    return Boolean(document.execCommand('copy'));
  } catch {
    return false;
  } finally {
    if (ta && ta.parentNode) ta.parentNode.removeChild(ta);
  }
}

async function copyText(text, successMsg, duration = 2500) {
  if (!text) return;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      showToast(successMsg, duration);
      return;
    }
  } catch {
    // Fallback ke execCommand
  }
  if (fallbackCopyText(text)) {
    showToast(successMsg, duration);
  } else {
    showToast(text, 3400);
  }
}

async function shareIdea(item) {
  const url = buildIdeaShareUrl(item.id);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: item.title,
        text: `${item.category}${item.ticker ? ` • ${item.ticker}` : ''} (${item.bias}) — ${item.title}`,
        url
      });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  await copyText(url, 'Tautan publikasi disalin!');
}

// ========================================================
// Event Bindings
// ========================================================
function bindEvents() {
  // Fallback logo emiten jika CDN Stockbit gagal dimuat (tanpa inline onerror)
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    const fallback = img.dataset.fallbackText;
    if (!fallback) return;
    const parent = img.parentElement;
    if (parent) {
      parent.textContent = fallback;
    }
  }, true);

  // Filter chips
  dom.chips.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.cat || 'All';
      syncUrl({ ideaId: '', category: state.category, replace: true });
      renderFeed();
    });
  });

  // Outcome summary pills (TP / SL / BE) di hero
  dom.outcomeStats?.addEventListener('click', (e) => {
    const pill = e.target.closest('button[data-status-pill]');
    if (!pill) return;
    const clicked = pill.dataset.statusPill || 'All';
    state.status = state.status === clicked ? 'All' : clicked;
    renderFeed();
  });

  // Bias summary pills di hero
  dom.biasStats?.addEventListener('click', (e) => {
    const pill = e.target.closest('button[data-bias-pill]');
    if (!pill) return;
    const clicked = pill.dataset.biasPill || 'All';
    state.bias = state.bias === clicked ? 'All' : clicked;
    renderFeed();
  });

  dom.statusSelect?.addEventListener('change', () => {
    state.status = VALID_STATUSES.has(dom.statusSelect.value) ? dom.statusSelect.value : 'All';
    renderFeed();
  });

  dom.biasSelect?.addEventListener('change', () => {
    state.bias = VALID_BIASES.has(dom.biasSelect.value) ? dom.biasSelect.value : 'All';
    renderFeed();
  });

  dom.sortSelect?.addEventListener('change', () => {
    state.sort = dom.sortSelect.value === 'updated' ? 'updated' : 'newest';
    renderFeed();
  });

  dom.searchInput?.addEventListener('input', () => {
    state.search = dom.searchInput.value;
    if (dom.searchClearBtn) dom.searchClearBtn.hidden = !state.search;
    renderFeed();
  });

  dom.searchClearBtn?.addEventListener('click', () => {
    state.search = '';
    if (dom.searchInput) {
      dom.searchInput.value = '';
      dom.searchInput.focus();
    }
    dom.searchClearBtn.hidden = true;
    renderFeed();
  });

  // Feed delegation
  dom.feed?.addEventListener('click', (e) => {
    const resetBtn = e.target.closest('[data-reset-filters]');
    if (resetBtn) {
      state.category = 'All';
      state.status = 'All';
      state.bias = 'All';
      state.search = '';
      state.sort = 'newest';
      syncUrl({ ideaId: '', category: 'All', replace: true });
      renderFeed();
      return;
    }

    const zoomBtn = e.target.closest('[data-zoom-id]');
    if (zoomBtn) {
      e.preventDefault();
      e.stopPropagation();
      const item = state.ideas.find((x) => x.id === zoomBtn.dataset.zoomId);
      if (item?.imageDataUrl) openLightbox(item.imageDataUrl, item.title, zoomBtn);
      return;
    }

    const bmBtn = e.target.closest('[data-bookmark-id]');
    if (bmBtn) {
      e.preventDefault();
      e.stopPropagation();
      toggleBookmark(bmBtn.dataset.bookmarkId);
      return;
    }

    const copyBtn = e.target.closest('[data-copy-id]');
    if (copyBtn) {
      e.preventDefault();
      e.stopPropagation();
      void copyText(buildIdeaShareUrl(copyBtn.dataset.copyId), 'Tautan ide disalin!');
      return;
    }

    const openLink = e.target.closest('[data-open-id]');
    if (openLink) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      openIdeaDetail(openLink.dataset.openId, { pushHistory: true });
    }
  });

  // Detail top bar
  dom.backToFeedBtn?.addEventListener('click', () => closeIdeaDetail({ pushHistory: true }));
  dom.detailTopBookmarkBtn?.addEventListener('click', () => {
    if (state.activeIdeaId) toggleBookmark(state.activeIdeaId);
  });
  dom.detailTopCopyBtn?.addEventListener('click', () => {
    if (state.activeIdeaId) void copyText(buildIdeaShareUrl(state.activeIdeaId), 'Tautan publikasi disalin!');
  });

  // Detail delegation
  dom.detailContent?.addEventListener('click', (e) => {
    const backBtn = e.target.closest('[data-back-feed]');
    if (backBtn) {
      closeIdeaDetail({ pushHistory: true });
      return;
    }

    const item = state.ideas.find((x) => x.id === state.activeIdeaId);
    if (!item) return;

    const zoomEl = e.target.closest('[data-detail-zoom]');
    if (zoomEl && item.imageDataUrl) {
      openLightbox(item.imageDataUrl, item.title, zoomEl);
      return;
    }

    if (e.target.closest('[data-detail-bookmark]')) {
      toggleBookmark(item.id);
      return;
    }
    if (e.target.closest('[data-detail-copy-link]')) {
      void copyText(buildIdeaShareUrl(item.id), 'Tautan publikasi disalin!');
      return;
    }
    if (e.target.closest('[data-detail-copy-summary]')) {
      void copyText(buildIdeaSummaryText(item), 'Ringkasan analisa disalin!');
      return;
    }
    if (e.target.closest('[data-detail-share]')) {
      void shareIdea(item);
      return;
    }

    const relBtn = e.target.closest('[data-open-related]');
    if (relBtn) {
      openIdeaDetail(relBtn.dataset.openRelated, { pushHistory: true });
      return;
    }

    const tagBtn = e.target.closest('button[data-tag-type]');
    if (tagBtn) {
      const tType = tagBtn.dataset.tagType;
      const tVal = tagBtn.dataset.tagVal || '';
      if (tType === 'cat' && VALID_CATEGORIES.has(tVal)) {
        state.category = tVal;
        state.status = 'All';
        state.bias = 'All';
        state.search = '';
      } else if (tType === 'status' && VALID_STATUSES.has(tVal)) {
        state.category = 'All';
        state.status = tVal;
        state.bias = 'All';
        state.search = '';
      } else if (tType === 'bias' && VALID_BIASES.has(tVal)) {
        state.category = 'All';
        state.status = 'All';
        state.bias = tVal;
        state.search = '';
      } else if (tType === 'search') {
        state.category = 'All';
        state.status = 'All';
        state.bias = 'All';
        state.search = tVal;
      }
      state.savedScrollY = 0;
      closeIdeaDetail({ pushHistory: true });
    }
  });

  // Lightbox controls
  dom.lightboxCloseBtn?.addEventListener('click', closeLightbox);
  dom.lightboxZoomBtn?.addEventListener('click', () => setLightboxZoom(!state.lightboxZoomed));
  dom.lightboxStage?.addEventListener('click', (e) => {
    if (e.target === dom.lightboxImg) {
      setLightboxZoom(!state.lightboxZoomed);
    }
  });
  dom.lightboxModal?.addEventListener('click', (e) => {
    if (e.target === dom.lightboxModal) closeLightbox();
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isDisclaimerOpen()) {
        closeDisclaimerModal({ persistChoice: false, acknowledgeSession: true });
      } else if (isTourOpen()) {
        closeTour({ markDone: false });
      } else if (dom.lightboxModal?.classList.contains('open')) {
        closeLightbox();
      } else if (state.activeIdeaId) {
        closeIdeaDetail({ pushHistory: true });
      }
    }
  });

  // Browser back/forward navigation
  window.addEventListener('popstate', () => {
    const params = new URLSearchParams(window.location.search);
    const ideaParam = params.get('idea') || '';
    const catParam = params.get('cat') || 'All';
    state.activeIdeaId = ideaParam;
    if (!ideaParam && VALID_CATEGORIES.has(catParam)) {
      state.category = catParam;
    }
    renderView();
  });

  window.addEventListener('resize', syncStickyOffset, { passive: true });
  if (typeof ResizeObserver === 'function' && dom.widgetTop) {
    const ro = new ResizeObserver(syncStickyOffset);
    ro.observe(dom.widgetTop);
  }
}

// ========================================================
// Bootstrap
// ========================================================
function applyAppVersion() {
  const label = `v${String(CONFIG.APP_VERSION || '1.0.0').replace(/^v/i, '')}`;
  document.querySelectorAll('[data-app-version]').forEach((el) => {
    el.textContent = label;
  });
}

async function init() {
  initTheme();
  applyAppVersion();
  bindEvents();
  initDisclaimer({ onModalChange: syncModalOpenClass, bindEscape: false });
  initTour({ mode: 'user', page: 'mappingidea', auto: false, onModalChange: syncModalOpenClass });
  initPWA({
    showToast,
    onModalChange: syncModalOpenClass,
    onBannerChange: syncStickyOffset
  });
  syncStickyOffset();
  renderView();

  if (!isGlobalFirebaseConfigured()) {
    state.loadError = true;
    dom.statusStrip?.classList.add('demo');
    if (dom.statusText) dom.statusText.textContent = 'Firebase belum dikonfigurasi di js/config.js';
    renderView();
    return;
  }

  try {
    if (dom.statusText) dom.statusText.textContent = 'Menghubungkan ke Firestore...';
    await subscribeGlobalIdeas(
      (rows) => {
        state.ideas = rows;
        state.loaded = true;
        state.loadError = false;
        dom.statusStrip?.classList.remove('offline', 'demo', 'sheet-warn');
        if (dom.statusText) dom.statusText.textContent = `Live • ${rows.length} Mapping Idea`;
        renderView();
      },
      (err) => {
        console.warn('Snapshot global_ideas error:', err);
        state.loadError = true;
        dom.statusStrip?.classList.add('sheet-warn');
        if (dom.statusText) dom.statusText.textContent = 'Gagal memuat global_ideas — periksa koneksi atau Firestore Rules';
        renderView();
      }
    );
  } catch (err) {
    console.error(err);
    state.loadError = true;
    dom.statusStrip?.classList.add('offline');
    if (dom.statusText) dom.statusText.textContent = 'Tidak dapat terhubung ke Firestore';
    renderView();
  }
}

init();
