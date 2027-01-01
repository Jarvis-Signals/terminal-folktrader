/**
 * Interaksi lanjutan chart Screener (ala TradingView):
 * - Geser bebas vertikal & horizontal (auto-scale otomatis nonaktif saat ditarik vertikal)
 * - Deteksi drag & double-click sumbu harga kanan
 * - Klik-kanan context menu (Reset chart view, Copy price, Auto-scale, Muat ulang)
 * - Gap kanan responsif standar TradingView & pintasan Alt+R
 */

function getResponsiveRightOffset(width) {
  const w = Number(width) || 0;
  if (w > 0 && w < 480) return 4;
  if (w > 0 && w < 900) return 6;
  return 8;
}

function formatDisplayPrice(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '-';
  const safeNum = Math.abs(num) < 0.005 ? 0 : num;
  const isWhole = Math.abs(safeNum - Math.round(safeNum)) < 0.005;
  return safeNum.toLocaleString('id-ID', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2
  });
}

function formatCopyPrice(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '';
  return Math.abs(num - Math.round(num)) < 0.005
    ? String(Math.round(num))
    : num.toFixed(2);
}

async function copyTextSafe(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Lanjut ke fallback textarea
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

const ICON_RESET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>';

export function createChartInteractionController({
  mount,
  resetBtn = null,
  getChart,
  getMainSeries,
  getLastPrice = () => null,
  onRefresh = null,
  onNotify = null,
  isLocked = () => false
}) {
  let menuEl = null;
  let listenersBound = false;
  let viewModified = false;
  let autoScaleOn = true;
  let drag = null;

  function notify(msg) {
    if (typeof onNotify === 'function' && msg) onNotify(msg);
  }

  function getPriceScale() {
    const series = getMainSeries?.();
    if (!series || typeof series.priceScale !== 'function') return null;
    try {
      return series.priceScale();
    } catch {
      return null;
    }
  }

  function getPriceScaleWidth() {
    const ps = getPriceScale();
    const mountW = mount?.clientWidth || 0;
    if (ps && typeof ps.width === 'function') {
      const w = Number(ps.width());
      if (Number.isFinite(w) && w > 0 && (mountW <= 0 || w < mountW)) return w;
    }
    return 84;
  }

  function getMainPaneHeight() {
    const chart = getChart?.();
    if (chart && typeof chart.panes === 'function') {
      try {
        const panes = chart.panes();
        if (Array.isArray(panes) && panes.length > 0 && typeof panes[0]?.getHeight === 'function') {
          const h = Number(panes[0].getHeight());
          if (Number.isFinite(h) && h > 0) return h;
        }
      } catch {
        // Fallback ke tinggi mount
      }
    }
    return Math.max(120, (mount?.clientHeight || 320) - 28);
  }

  function getPaneCount() {
    const chart = getChart?.();
    if (chart && typeof chart.panes === 'function') {
      try {
        const panes = chart.panes();
        if (Array.isArray(panes)) return panes.length;
      } catch {
        // Abaikan
      }
    }
    return 1;
  }

  function setAutoScale(enabled) {
    const ps = getPriceScale();
    autoScaleOn = Boolean(enabled);
    if (!ps) return;
    try {
      if (typeof ps.setAutoScale === 'function') {
        ps.setAutoScale(autoScaleOn);
      } else if (typeof ps.applyOptions === 'function') {
        ps.applyOptions({ autoScale: autoScaleOn });
      }
    } catch {
      // Abaikan jika series belum siap
    }
  }

  function setViewModified(modified) {
    viewModified = Boolean(modified);
  }

  function isMenuOpen() {
    return Boolean(menuEl && !menuEl.hidden);
  }

  function closeMenu() {
    if (menuEl) menuEl.hidden = true;
  }

  function cancelDrag() {
    drag = null;
    mount?.classList.remove('is-panning');
  }

  function resetView({ silent = false } = {}) {
    cancelDrag();
    closeMenu();
    const chart = getChart?.();
    setAutoScale(true);
    if (chart) {
      try {
        const ro = getResponsiveRightOffset(mount?.clientWidth || window.innerWidth);
        chart.timeScale().applyOptions({ rightOffset: ro, rightBarStaysOnScroll: true });
        chart.timeScale().fitContent();
      } catch {
        // Abaikan jika data belum tersedia
      }
    }
    setViewModified(false);
    if (!silent) notify('Tampilan chart direset');
  }

  function resetState() {
    cancelDrag();
    closeMenu();
    autoScaleOn = true;
    setViewModified(false);
  }

  function getPriceAtLocalY(localY) {
    const series = getMainSeries?.();
    const paneH = getMainPaneHeight();
    if (series && typeof series.coordinateToPrice === 'function' && localY >= 0 && localY <= paneH) {
      try {
        const p = series.coordinateToPrice(localY);
        if (Number.isFinite(p)) return p;
      } catch {
        // Fallback ke harga penutupan terakhir
      }
    }
    const fallback = Number(getLastPrice?.());
    return Number.isFinite(fallback) ? fallback : null;
  }

  function ensureMenuEl() {
    if (menuEl) return menuEl;
    menuEl = document.createElement('div');
    menuEl.className = 'sc-ctx-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.setAttribute('aria-label', 'Menu chart');
    menuEl.hidden = true;
    menuEl.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.appendChild(menuEl);
    return menuEl;
  }

  function buildMenuItem({ iconHtml, label, shortcut = '', active = false, disabled = false, onSelect }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `sc-ctx-item${active ? ' is-active' : ''}`;
    btn.setAttribute('role', 'menuitem');
    if (disabled) btn.disabled = true;

    const icon = document.createElement('span');
    icon.className = 'sc-ctx-ico';
    icon.innerHTML = iconHtml || '';

    const text = document.createElement('span');
    text.className = 'sc-ctx-label';
    text.textContent = label;

    btn.append(icon, text);

    if (shortcut) {
      const kbd = document.createElement('span');
      kbd.className = 'sc-ctx-kbd';
      kbd.textContent = shortcut;
      btn.appendChild(kbd);
    }

    btn.addEventListener('click', () => {
      closeMenu();
      if (!disabled && typeof onSelect === 'function') onSelect();
    });
    return btn;
  }

  function openMenuAt(clientX, clientY, priceAtCursor) {
    const el = ensureMenuEl();
    el.innerHTML = '';

    const hasPrice = Number.isFinite(priceAtCursor);
    const priceDisplay = hasPrice ? formatDisplayPrice(priceAtCursor) : '';
    const priceCopy = hasPrice ? formatCopyPrice(priceAtCursor) : '';

    el.appendChild(buildMenuItem({
      iconHtml: ICON_RESET,
      label: 'Reset chart view',
      shortcut: 'Alt+R',
      onSelect: () => resetView({ silent: false })
    }));

    el.appendChild(buildMenuItem({
      iconHtml: ICON_COPY,
      label: hasPrice ? `Copy price ${priceDisplay}` : 'Copy price',
      disabled: !hasPrice,
      onSelect: async () => {
        const ok = await copyTextSafe(priceCopy);
        notify(ok ? `Harga ${priceDisplay} disalin` : 'Gagal menyalin harga');
      }
    }));

    const sep = document.createElement('div');
    sep.className = 'sc-ctx-sep';
    sep.setAttribute('role', 'separator');
    el.appendChild(sep);

    el.appendChild(buildMenuItem({
      iconHtml: autoScaleOn ? ICON_CHECK : '',
      label: 'Auto-scale harga',
      shortcut: autoScaleOn ? 'Aktif' : 'Off',
      active: autoScaleOn,
      onSelect: () => {
        if (autoScaleOn) {
          setAutoScale(false);
          setViewModified(true);
          notify('Auto-scale harga dinonaktifkan');
        } else {
          setAutoScale(true);
          setViewModified(false);
          notify('Auto-scale harga aktif');
        }
      }
    }));

    if (typeof onRefresh === 'function') {
      el.appendChild(buildMenuItem({
        iconHtml: ICON_REFRESH,
        label: 'Muat ulang chart',
        onSelect: () => onRefresh()
      }));
    }

    el.style.left = '0px';
    el.style.top = '0px';
    el.hidden = false;

    const pad = 8;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
    const vh = window.innerHeight || document.documentElement.clientHeight || 768;
    const mw = el.offsetWidth || 236;
    const mh = el.offsetHeight || 168;
    const left = Math.max(pad, Math.min(clientX, vw - mw - pad));
    const top = Math.max(pad, Math.min(clientY, vh - mh - pad));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  function onMountPointerDown(e) {
    if (!mount || isLocked()) return;
    if (e.button !== 0) return;
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    if (e.target && e.target.closest && (e.target.closest('#scResetChartBtn') || e.target.closest('#scChartState'))) return;

    closeMenu();

    const chart = getChart?.();
    const series = getMainSeries?.();
    if (!chart || !series) return;

    const rect = mount.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const paneH = getMainPaneHeight();
    const psW = getPriceScaleWidth();
    const isAxisDrag = localX >= rect.width - psW && localY >= 0 && localY <= paneH;
    const paneBottomLimit = getPaneCount() > 1 ? paneH - 6 : paneH;

    if (!isAxisDrag && (localY < 0 || localY > paneBottomLimit)) return;

    drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      anchorY: e.clientY,
      isAxisDrag,
      paneH,
      vertEngaged: false,
      panCursorSet: false,
      initialRange: null,
      pricePerPx: 0
    };
  }

  function onWindowPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
      cancelDrag();
      return;
    }

    const totalDx = e.clientX - drag.startX;
    const totalDy = e.clientY - drag.startY;

    if (drag.isAxisDrag) {
      if (Math.abs(totalDy) >= 2) {
        autoScaleOn = false;
        setViewModified(true);
      }
      return;
    }

    if (!drag.panCursorSet && Math.hypot(totalDx, totalDy) >= 2) {
      drag.panCursorSet = true;
      mount?.classList.add('is-panning');
    }

    if (!viewModified && Math.abs(totalDx) >= 12) {
      setViewModified(true);
    }

    if (!drag.vertEngaged && Math.abs(totalDy) >= 4) {
      const ps = getPriceScale();
      const series = getMainSeries?.();
      if (!ps || !series || typeof ps.getVisibleRange !== 'function' || typeof ps.setVisibleRange !== 'function') {
        return;
      }
      let range = null;
      try {
        range = ps.getVisibleRange();
      } catch {
        range = null;
      }
      if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to) || range.to <= range.from) {
        return;
      }

      const yA = Math.max(8, drag.paneH * 0.25);
      const yB = Math.min(drag.paneH - 8, drag.paneH * 0.75);
      let pricePerPx = (range.to - range.from) / Math.max(1, drag.paneH * 0.7);
      try {
        const pA = series.coordinateToPrice(yA);
        const pB = series.coordinateToPrice(yB);
        if (Number.isFinite(pA) && Number.isFinite(pB) && pA > pB && yB > yA) {
          pricePerPx = (pA - pB) / (yB - yA);
        }
      } catch {
        // Pakai fallback linear
      }

      drag.vertEngaged = true;
      drag.anchorY = e.clientY;
      drag.initialRange = { from: range.from, to: range.to };
      drag.pricePerPx = pricePerPx;
      setAutoScale(false);
      setViewModified(true);
    }

    if (drag.vertEngaged && drag.initialRange) {
      const ps = getPriceScale();
      if (!ps || typeof ps.setVisibleRange !== 'function') return;
      const dy = e.clientY - drag.anchorY;
      const delta = dy * drag.pricePerPx;
      const nextFrom = drag.initialRange.from + delta;
      const nextTo = drag.initialRange.to + delta;
      if (Number.isFinite(nextFrom) && Number.isFinite(nextTo) && nextTo > nextFrom) {
        try {
          ps.setVisibleRange({ from: nextFrom, to: nextTo });
        } catch {
          // Abaikan jika range di luar batas numerik
        }
      }
    }
  }

  function onWindowPointerEnd(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    cancelDrag();
  }

  function onMountWheel(e) {
    if (!mount || isLocked()) return;
    if (!getChart?.() || !getMainSeries?.()) return;
    if (e.target && e.target.closest && (e.target.closest('#scChartState') || e.target.closest('#scResetChartBtn'))) return;
    if (!viewModified) setViewModified(true);
  }

  function onMountDblClick(e) {
    if (!mount || isLocked()) return;
    if (!getChart?.() || !getMainSeries?.()) return;
    if (e.target && e.target.closest && (e.target.closest('#scChartState') || e.target.closest('#scResetChartBtn'))) return;
    const rect = mount.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const paneH = getMainPaneHeight();
    const psW = getPriceScaleWidth();
    if (localX >= rect.width - psW && localY >= 0 && localY <= paneH) {
      setAutoScale(true);
      setViewModified(false);
    }
  }

  function onMountContextMenu(e) {
    if (!mount || isLocked()) return;
    const chart = getChart?.();
    const series = getMainSeries?.();
    if (!chart || !series) return;
    if (e.target && e.target.closest && e.target.closest('#scChartState')) return;
    e.preventDefault();
    cancelDrag();
    const rect = mount.getBoundingClientRect();
    const localY = e.clientY - rect.top;
    openMenuAt(e.clientX, e.clientY, getPriceAtLocalY(localY));
  }

  function onDocumentPointerDown(e) {
    if (!isMenuOpen()) return;
    if (menuEl && menuEl.contains(e.target)) return;
    closeMenu();
  }

  function onViewportChange() {
    closeMenu();
    const chart = getChart?.();
    if (chart) {
      try {
        const ro = getResponsiveRightOffset(mount?.clientWidth || window.innerWidth);
        chart.timeScale().applyOptions({ rightOffset: ro });
      } catch {
        // Abaikan jika chart belum siap
      }
    }
  }

  function attach() {
    if (!mount || listenersBound) return;
    listenersBound = true;
    mount.addEventListener('pointerdown', onMountPointerDown);
    mount.addEventListener('wheel', onMountWheel, { passive: true });
    mount.addEventListener('dblclick', onMountDblClick);
    mount.addEventListener('contextmenu', onMountContextMenu);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerEnd);
    window.addEventListener('pointercancel', onWindowPointerEnd);
    window.addEventListener('blur', cancelDrag);
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
  }

  function detach() {
    cancelDrag();
    closeMenu();
    if (listenersBound && mount) {
      mount.removeEventListener('pointerdown', onMountPointerDown);
      mount.removeEventListener('wheel', onMountWheel);
      mount.removeEventListener('dblclick', onMountDblClick);
      mount.removeEventListener('contextmenu', onMountContextMenu);
    }
    if (listenersBound) {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);
      window.removeEventListener('blur', cancelDrag);
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
      listenersBound = false;
    }
    if (menuEl) {
      menuEl.remove();
      menuEl = null;
    }
  }

  return { attach, detach, resetView, resetState, closeMenu, isMenuOpen };
}
