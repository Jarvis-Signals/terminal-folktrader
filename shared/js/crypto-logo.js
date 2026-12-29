export const DEFAULT_LOGOKIT_CRYPTO_BASE_URL = 'https://img.logokit.com/crypto';

const EXACT_SYMBOLS = new Set([
  'USDT', 'USDC', 'BUSD', 'DAI', 'TUSD', 'FDUSD',
  'USDP', 'USDD', 'USDE', 'USDS', 'PYUSD', 'RLUSD',
  'GUSD', 'CRVUSD'
]);

const QUOTE_SUFFIXES = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'USD', 'IDR', 'EUR'];

export function normalizeCryptoLogoSymbol(raw) {
  let sym = String(raw || '').trim().toUpperCase();
  if (!sym) return '';

  // Tolak format non-crypto (saham IDX, forex, futures, indeks)
  if (/\.(?:JK|IDX)$/i.test(sym) || sym.includes('=X') || sym.includes('=F') || sym.startsWith('^')) {
    return '';
  }

  // Hapus prefix exchange (mis. BINANCE:BTCUSDT -> BTCUSDT)
  if (sym.includes(':')) {
    sym = sym.split(':').pop() || '';
  }

  // Hapus suffix perpetual (mis. BTCUSDT.P / BTC-PERP)
  sym = sym.replace(/\.(?:P|PERP)$/i, '').replace(/-PERP$/i, '');

  // Pisahkan quote currency jika memakai separator (BTC/USDT, BTC-USD, BTC_IDR)
  if (/[/\-_]/.test(sym)) {
    sym = sym.split(/[/\-_]/)[0] || '';
  }

  // Hapus quote currency bersambung kecuali stablecoin yang memang berakhir USD*
  if (!EXACT_SYMBOLS.has(sym)) {
    for (const suffix of QUOTE_SUFFIXES) {
      if (sym.endsWith(suffix) && sym.length - suffix.length >= 2) {
        sym = sym.slice(0, -suffix.length);
        break;
      }
    }
  }

  return /^[A-Z0-9]{1,15}$/.test(sym) ? sym : '';
}

export function resolveCryptoLogoSymbol(item) {
  if (!item || String(item.category || '').trim() !== 'Crypto') return '';
  const fromTicker = normalizeCryptoLogoSymbol(item.ticker);
  if (fromTicker) return fromTicker;
  return normalizeCryptoLogoSymbol(item.yahooSymbol);
}

export function buildCryptoLogoAlt(rawSymbol) {
  const sym = normalizeCryptoLogoSymbol(rawSymbol);
  if (!sym) return '';
  return `${sym} logo (identification only, no affiliation)`;
}

export function buildCryptoLogoUrl(rawSymbol, { baseUrl = DEFAULT_LOGOKIT_CRYPTO_BASE_URL, token = '' } = {}) {
  const sym = normalizeCryptoLogoSymbol(rawSymbol);
  const cleanToken = String(token || '').trim();
  if (!sym || !cleanToken || cleanToken.includes('<publishable-api-token>')) return '';

  const rawBase = String(baseUrl || DEFAULT_LOGOKIT_CRYPTO_BASE_URL).trim().replace(/\/+$/, '');
  if (!/^https:\/\//i.test(rawBase)) return '';

  return `${rawBase}/${encodeURIComponent(sym)}?token=${encodeURIComponent(cleanToken)}`;
}

export function getCryptoBadgeStyle(symbol, fallbackRaw = '') {
  const key = String(symbol || fallbackRaw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (key === 'BTC' || key.startsWith('BTC')) return { cls: 'is-btc', text: '₿' };
  if (key === 'ETH' || key.startsWith('ETH')) return { cls: 'is-eth', text: 'Ξ' };
  if (key === 'SOL' || key.startsWith('SOL')) return { cls: 'is-sol', text: 'S' };
  return { cls: 'is-crypto', text: key.slice(0, 2) || 'CR' };
}

export function bindCryptoLogoPreview({
  tickerInput,
  categoryInput,
  yahooSymbolInput = null,
  previewEl,
  baseUrl = DEFAULT_LOGOKIT_CRYPTO_BASE_URL,
  token = '',
  debounceMs = 350,
  minLength = 2
}) {
  if (!previewEl || !categoryInput || (!tickerInput && !yahooSymbolInput)) {
    return { sync() {}, reset() {}, destroy() {} };
  }

  const slotEl = previewEl.querySelector('[data-role="slot"]');
  const symbolEl = previewEl.querySelector('[data-role="symbol"]');
  const badgeEl = previewEl.querySelector('[data-role="badge"]');
  const statusEl = previewEl.querySelector('[data-role="status"]');

  let timerId = null;
  let activeRequestId = 0;
  let lastSymbol = '';
  let currentState = 'idle'; // idle | typing | loading | loaded | error
  let isComposing = false;

  const BADGE_CLASSES = ['is-btc', 'is-eth', 'is-sol', 'is-crypto'];

  function renderFallback(sym) {
    if (!slotEl) return;
    const style = getCryptoBadgeStyle(sym);
    slotEl.classList.remove(...BADGE_CLASSES);
    slotEl.classList.add(style.cls);
    const span = document.createElement('span');
    span.className = 'mi-logo-preview__fallback';
    span.textContent = sym ? style.text : '?';
    slotEl.replaceChildren(span);
  }

  function setState(state, { symbol = '—', badge = '', status = '', hidden = false } = {}) {
    currentState = state;
    previewEl.dataset.state = state;
    previewEl.hidden = hidden;
    if (symbolEl) symbolEl.textContent = symbol;
    if (badgeEl) badgeEl.textContent = badge;
    if (statusEl) statusEl.textContent = status;
  }

  function clearPendingTimer() {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  function hidePreview() {
    clearPendingTimer();
    activeRequestId += 1;
    lastSymbol = '';
    renderFallback('');
    setState('idle', { hidden: true });
  }

  function getActiveRawInput() {
    const tickerVal = String(tickerInput?.value || '').trim();
    if (tickerVal) return tickerVal;
    return String(yahooSymbolInput?.value || '').trim();
  }

  function loadLogo(sym) {
    clearPendingTimer();
    if (sym === lastSymbol && (currentState === 'loading' || currentState === 'loaded')) {
      return;
    }

    const requestId = ++activeRequestId;
    lastSymbol = sym;

    const url = buildCryptoLogoUrl(sym, { baseUrl, token });
    if (!url) {
      renderFallback(sym);
      setState('error', {
        symbol: sym,
        badge: 'Nonaktif',
        status: 'LOGOKIT_TOKEN belum diatur di js/config.js — menampilkan badge inisial.'
      });
      return;
    }

    renderFallback(sym);
    setState('loading', {
      symbol: sym,
      badge: 'Memuat',
      status: `Memeriksa logo ${sym} di LogoKit...`
    });

    // Sengaja tanpa data-fallback-text agar tidak ditimpa listener error global mapping-idea.js
    const img = new Image();
    img.alt = buildCryptoLogoAlt(sym);
    img.decoding = 'async';
    img.referrerPolicy = 'strict-origin-when-cross-origin';

    img.addEventListener('load', () => {
      if (requestId !== activeRequestId) return;
      if (!img.naturalWidth) {
        renderFallback(sym);
        setState('error', {
          symbol: sym,
          badge: 'Fallback',
          status: `Logo ${sym} kosong atau tidak valid — otomatis memakai badge inisial.`
        });
        return;
      }
      if (slotEl) {
        slotEl.replaceChildren(img);
      }
      setState('loaded', {
        symbol: sym,
        badge: 'Logo aktif',
        status: `Simbol terdeteksi: ${sym}`
      });
    }, { once: true });

    img.addEventListener('error', () => {
      if (requestId !== activeRequestId) return;
      renderFallback(sym);
      setState('error', {
        symbol: sym,
        badge: 'Fallback',
        status: `Logo ${sym} tidak tersedia — otomatis memakai badge inisial.`
      });
    }, { once: true });

    img.src = url;
  }

  function evaluate({ immediate = false } = {}) {
    clearPendingTimer();

    if (String(categoryInput.value || '').trim() !== 'Crypto') {
      hidePreview();
      return;
    }

    const raw = getActiveRawInput();
    if (!raw) {
      hidePreview();
      return;
    }

    const sym = normalizeCryptoLogoSymbol(raw);
    if (!sym || sym.length < minLength) {
      activeRequestId += 1;
      lastSymbol = '';
      renderFallback(sym);
      setState('typing', {
        symbol: sym || raw.toUpperCase(),
        badge: 'Mengetik',
        status: `Ketik minimal ${minLength} karakter ticker crypto.`
      });
      return;
    }

    if (sym === lastSymbol && currentState === 'loaded') {
      previewEl.hidden = false;
      return;
    }

    if (immediate) {
      loadLogo(sym);
      return;
    }

    activeRequestId += 1;
    renderFallback(sym);
    setState('typing', {
      symbol: sym,
      badge: 'Menunggu',
      status: `Mengecek logo ${sym} setelah berhenti mengetik...`
    });

    timerId = setTimeout(() => {
      timerId = null;
      loadLogo(sym);
    }, debounceMs);
  }

  const onInput = () => {
    if (isComposing) return;
    evaluate({ immediate: false });
  };
  const onCompositionStart = () => { isComposing = true; };
  const onCompositionEnd = () => {
    isComposing = false;
    evaluate({ immediate: false });
  };
  const onCategoryChange = () => evaluate({ immediate: true });
  const onBlur = () => {
    if (timerId !== null) evaluate({ immediate: true });
  };

  tickerInput?.addEventListener('input', onInput);
  tickerInput?.addEventListener('compositionstart', onCompositionStart);
  tickerInput?.addEventListener('compositionend', onCompositionEnd);
  tickerInput?.addEventListener('blur', onBlur);
  yahooSymbolInput?.addEventListener('input', onInput);
  yahooSymbolInput?.addEventListener('compositionstart', onCompositionStart);
  yahooSymbolInput?.addEventListener('compositionend', onCompositionEnd);
  yahooSymbolInput?.addEventListener('blur', onBlur);
  categoryInput.addEventListener('change', onCategoryChange);

  return {
    sync({ immediate = true } = {}) { evaluate({ immediate }); },
    reset() { hidePreview(); },
    destroy() {
      clearPendingTimer();
      activeRequestId += 1;
      tickerInput?.removeEventListener('input', onInput);
      tickerInput?.removeEventListener('compositionstart', onCompositionStart);
      tickerInput?.removeEventListener('compositionend', onCompositionEnd);
      tickerInput?.removeEventListener('blur', onBlur);
      yahooSymbolInput?.removeEventListener('input', onInput);
      yahooSymbolInput?.removeEventListener('compositionstart', onCompositionStart);
      yahooSymbolInput?.removeEventListener('compositionend', onCompositionEnd);
      yahooSymbolInput?.removeEventListener('blur', onBlur);
      categoryInput.removeEventListener('change', onCategoryChange);
    }
  };
}
