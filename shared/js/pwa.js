/**
 * Modul PWA: registrasi Service Worker, prompt install (Chromium),
 * panduan Add to Home Screen (iOS/iPadOS), dan pembaruan manual (tanpa auto-reload).
 */

const AUTO_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

let pwaInitialized = false;
let deferredPrompt = null;
let waitingWorker = null;
let swRegistration = null;
let isReloading = false;
let userRequestedUpdate = false;
let isCheckingUpdate = false;
let lastCheckAt = 0;
let applyFallbackTimer = null;
const trackedWorkers = new WeakSet();

function isStandaloneMode() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isEmbeddedInIframe() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isIOSDevice() {
  const ua = window.navigator.userAgent || '';
  return (
    /iphone|ipad|ipod/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)
  );
}

function canRegisterServiceWorker() {
  if (!('serviceWorker' in navigator)) return false;
  const host = window.location.hostname;
  return (
    window.isSecureContext ||
    host === 'localhost' ||
    host === '127.0.0.1'
  );
}

function initPullToRefresh({ showToast, onRefresh } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (document.getElementById('dti-ptr-style')) return;

  const style = document.createElement('style');
  style.id = 'dti-ptr-style';
  style.textContent = `
    .dti-ptr {
      position: fixed;
      top: 0;
      left: 50%;
      z-index: 9999;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-radius: 999px;
      background: var(--bg-card, #181c24);
      border: 1px solid var(--border, rgba(148, 163, 184, 0.2));
      color: var(--text-main, #f1f5f9);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
      font-size: 0.78rem;
      font-weight: 600;
      line-height: 1;
      pointer-events: none;
      opacity: 0;
      transform: translate(-50%, -120%);
      transition: transform 0.22s ease, opacity 0.18s ease;
    }
    .dti-ptr.is-dragging {
      transition: none;
    }
    .dti-ptr.is-visible {
      opacity: 1;
    }
    .dti-ptr-icon {
      width: 16px;
      height: 16px;
      color: var(--primary, #38bdf8);
      transition: transform 0.16s ease;
      flex-shrink: 0;
    }
    .dti-ptr.is-ready .dti-ptr-icon {
      transform: rotate(180deg);
    }
    .dti-ptr.is-refreshing .dti-ptr-icon {
      animation: dtiPtrSpin 0.75s linear infinite;
    }
    @keyframes dtiPtrSpin {
      to { transform: rotate(360deg); }
    }
  `;
  document.head.appendChild(style);

  const indicator = document.createElement('div');
  indicator.className = 'dti-ptr';
  indicator.setAttribute('aria-hidden', 'true');
  indicator.innerHTML =
    '<svg class="dti-ptr-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 5v14"></path><path d="m19 12-7 7-7-7"></path>' +
    '</svg>' +
    '<span class="dti-ptr-text">Tarik untuk memuat ulang</span>';
  document.body.appendChild(indicator);

  const labelEl = indicator.querySelector('.dti-ptr-text');
  const iconEl = indicator.querySelector('.dti-ptr-icon');
  const ARROW_SVG = '<path d="M12 5v14"></path><path d="m19 12-7 7-7-7"></path>';
  const SPINNER_SVG = '<path d="M21 12a9 9 0 1 1-6.219-8.56"></path>';

  const THRESHOLD = 68;
  const MAX_PULL = 110;
  let startY = 0;
  let startX = 0;
  let pullDist = 0;
  let tracking = false;
  let refreshing = false;

  const isScrollableAncestorScrolled = (el) => {
    let cur = el;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur.scrollTop > 0) return true;
      cur = cur.parentElement;
    }
    return false;
  };

  const isInteractiveTarget = (el) =>
    Boolean(el && el.closest && el.closest('input, textarea, select, [contenteditable="true"]'));

  const resetIndicator = () => {
    pullDist = 0;
    tracking = false;
    indicator.classList.remove('is-dragging', 'is-visible', 'is-ready', 'is-refreshing');
    indicator.style.transform = 'translate(-50%, -120%)';
    if (iconEl) iconEl.innerHTML = ARROW_SVG;
    if (labelEl) labelEl.textContent = 'Tarik untuk memuat ulang';
  };

  window.addEventListener('touchstart', (e) => {
    if (refreshing || e.touches.length !== 1) return;
    if (document.body.classList.contains('modal-open') || document.querySelector('.modal-backdrop.open')) return;
    if ((window.scrollY || document.documentElement.scrollTop || 0) > 0) return;
    if (isInteractiveTarget(e.target) || isScrollableAncestorScrolled(e.target)) return;

    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    pullDist = 0;
    tracking = true;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!tracking || refreshing || e.touches.length !== 1) return;

    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;

    if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
      if (pullDist === 0) tracking = false;
      return;
    }

    if ((window.scrollY || document.documentElement.scrollTop || 0) > 0) {
      resetIndicator();
      return;
    }

    pullDist = Math.min(MAX_PULL, dy * 0.45);
    if (pullDist > 6) {
      e.preventDefault();
      const ready = pullDist >= THRESHOLD;
      indicator.classList.add('is-dragging', 'is-visible');
      indicator.classList.toggle('is-ready', ready);
      indicator.style.transform = `translate(-50%, ${Math.round(pullDist - 36)}px)`;
      if (labelEl) labelEl.textContent = ready ? 'Lepaskan untuk memuat ulang' : 'Tarik untuk memuat ulang';
    }
  }, { passive: false });

  const onTouchEnd = () => {
    if (!tracking || refreshing) return;
    const shouldRefresh = pullDist >= THRESHOLD;
    tracking = false;
    indicator.classList.remove('is-dragging');

    if (!shouldRefresh) {
      resetIndicator();
      return;
    }

    if (navigator.onLine === false) {
      if (typeof showToast === 'function') showToast('Tidak dapat memuat ulang saat offline.');
      resetIndicator();
      return;
    }

    refreshing = true;
    indicator.classList.remove('is-ready');
    indicator.classList.add('is-visible', 'is-refreshing');
    indicator.style.transform = 'translate(-50%, 18px)';
    if (iconEl) iconEl.innerHTML = SPINNER_SVG;
    if (labelEl) labelEl.textContent = 'Memperbarui...';

    if (typeof onRefresh === 'function') {
      Promise.resolve(onRefresh())
        .catch(() => {})
        .finally(() => {
          refreshing = false;
          resetIndicator();
        });
      return;
    }

    setTimeout(() => {
      window.location.reload();
    }, 280);
  };

  window.addEventListener('touchend', onTouchEnd, { passive: true });
  window.addEventListener('touchcancel', resetIndicator, { passive: true });
}

export function initPWA({ showToast, onModalChange, onBannerChange, onRefresh } = {}) {
  if (pwaInitialized) return;
  pwaInitialized = true;
  initPullToRefresh({ showToast, onRefresh });

  const installBtn = document.getElementById('installBtn');
  const updateBanner = document.getElementById('updateBanner');
  const updateBannerText =
    document.getElementById('updateBannerText') ||
    updateBanner?.querySelector('span') ||
    null;
  const reloadAppBtn = document.getElementById('reloadAppBtn');
  const dismissUpdateBtn = document.getElementById('dismissUpdateBtn');
  const checkUpdateBtns = Array.from(document.querySelectorAll('[data-check-update]'));
  const iosInstallModal = document.getElementById('iosInstallModal');
  const closeIosInstallBtn = document.getElementById('closeIosInstallBtn');

  const notify = (msg) => {
    if (typeof showToast === 'function') showToast(msg);
  };

  const syncLock = () => {
    if (typeof onModalChange === 'function') onModalChange();
  };

  const syncBanner = () => {
    if (typeof onBannerChange === 'function') onBannerChange();
  };

  const openIosModal = () => {
    if (!iosInstallModal) return;
    iosInstallModal.classList.add('open');
    syncLock();
  };

  const closeIosModal = () => {
    if (!iosInstallModal) return;
    iosInstallModal.classList.remove('open');
    syncLock();
  };

  const showUpdateBanner = (worker, message = 'Versi baru aplikasi tersedia.') => {
    waitingWorker = worker;
    if (updateBannerText) updateBannerText.textContent = message;
    if (reloadAppBtn) {
      reloadAppBtn.disabled = false;
      reloadAppBtn.textContent = 'Muat Ulang';
    }
    if (updateBanner) {
      updateBanner.hidden = false;
      syncBanner();
    }
  };

  const hideUpdateBanner = () => {
    if (updateBanner) {
      updateBanner.hidden = true;
      syncBanner();
    }
  };

  const setCheckButtonsState = (busy) => {
    checkUpdateBtns.forEach((btn) => {
      if (!btn.dataset.defaultLabel) btn.dataset.defaultLabel = btn.textContent.trim();
      btn.disabled = busy;
      btn.textContent = busy ? 'Mengecek...' : btn.dataset.defaultLabel;
    });
  };

  const standalone = isStandaloneMode();
  const inIframe = isEmbeddedInIframe();
  const ios = isIOSDevice();

  if (installBtn && !standalone && !inIframe) {
    if (ios) {
      installBtn.hidden = false;
      installBtn.title = 'Pasang di Layar Utama iPhone / iPad';
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredPrompt = event;
      installBtn.hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      installBtn.hidden = true;
      notify('Aplikasi berhasil dipasang!');
    });

    installBtn.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        deferredPrompt = null;
        if (choice.outcome === 'accepted') {
          installBtn.hidden = true;
        }
        return;
      }

      if (ios) {
        openIosModal();
      }
    });
  }

  closeIosInstallBtn?.addEventListener('click', closeIosModal);
  iosInstallModal?.addEventListener('click', (event) => {
    if (event.target === iosInstallModal) closeIosModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && iosInstallModal?.classList.contains('open')) {
      closeIosModal();
    }
  });

  reloadAppBtn?.addEventListener('click', () => {
    if (isReloading) return;
    userRequestedUpdate = true;

    if (reloadAppBtn) {
      reloadAppBtn.disabled = true;
      reloadAppBtn.textContent = 'Memuat ulang...';
    }

    const targetWorker = waitingWorker || swRegistration?.waiting || null;
    if (targetWorker && targetWorker.state !== 'redundant') {
      if (targetWorker.state === 'activated') {
        isReloading = true;
        window.location.reload();
        return;
      }

      targetWorker.postMessage({ type: 'SKIP_WAITING' });

      // Fallback hanya setelah user/admin sendiri menekan "Muat Ulang"
      clearTimeout(applyFallbackTimer);
      applyFallbackTimer = setTimeout(() => {
        if (!isReloading) {
          isReloading = true;
          window.location.reload();
        }
      }, 4000);
    } else {
      isReloading = true;
      window.location.reload();
    }
  });

  dismissUpdateBtn?.addEventListener('click', hideUpdateBanner);

  if (!canRegisterServiceWorker()) return;

  checkUpdateBtns.forEach((btn) => {
    btn.hidden = false;
  });

  const trackInstallingWorker = (worker) => {
    if (!worker || trackedWorkers.has(worker)) return;
    trackedWorkers.add(worker);

    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        showUpdateBanner(worker);
      }
    });
  };

  let hasController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const isInitialClaim = !hasController;
    hasController = true;

    // Instalasi pertama kali tidak perlu reload atau banner
    if (isInitialClaim) return;

    // Reload hanya pada tab tempat user/admin menekan tombol "Muat Ulang"
    if (userRequestedUpdate && !isReloading) {
      clearTimeout(applyFallbackTimer);
      isReloading = true;
      window.location.reload();
      return;
    }

    // Jika tab lain yang memicu update, jangan paksa tab ini reload
    waitingWorker = null;
    showUpdateBanner(null, 'Pembaruan telah aktif. Muat ulang manual saat Anda siap.');
  });

  const waitForInstallingOutcome = (worker, timeoutMs = 8000) =>
    new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => done('timeout'), timeoutMs);

      if (worker.state === 'installed') return done('installed');
      if (worker.state === 'redundant') return done('redundant');

      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') done('installed');
        if (worker.state === 'redundant') done('redundant');
      });
    });

  const checkForUpdatesManually = async () => {
    if (isCheckingUpdate) return;
    if (navigator.onLine === false) {
      notify('Tidak dapat mengecek pembaruan saat offline.');
      return;
    }
    if (!swRegistration) {
      notify('Layanan pembaruan belum siap. Coba lagi sebentar.');
      return;
    }

    isCheckingUpdate = true;
    setCheckButtonsState(true);
    try {
      await swRegistration.update();
      lastCheckAt = Date.now();

      if (swRegistration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(swRegistration.waiting);
        notify('Versi baru tersedia. Klik "Muat Ulang" untuk memperbarui.');
        return;
      }

      if (swRegistration.installing) {
        const installingRef = swRegistration.installing;
        trackInstallingWorker(installingRef);
        const outcome = await waitForInstallingOutcome(installingRef);
        if (outcome === 'installed' && navigator.serviceWorker.controller) {
          showUpdateBanner(swRegistration.waiting || installingRef);
          notify('Versi baru tersedia. Klik "Muat Ulang" untuk memperbarui.');
        } else if (outcome === 'redundant') {
          notify('Gagal mengunduh pembaruan. Coba lagi nanti.');
        } else {
          notify('Pembaruan sedang disiapkan di latar belakang.');
        }
        return;
      }

      notify('Aplikasi sudah menggunakan versi terbaru.');
    } catch {
      notify('Gagal mengecek pembaruan. Periksa koneksi Anda.');
    } finally {
      isCheckingUpdate = false;
      setCheckButtonsState(false);
    }
  };

  checkUpdateBtns.forEach((btn) => {
    btn.addEventListener('click', checkForUpdatesManually);
  });

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      swRegistration &&
      navigator.onLine !== false &&
      Date.now() - lastCheckAt >= AUTO_CHECK_COOLDOWN_MS
    ) {
      lastCheckAt = Date.now();
      swRegistration.update().catch(() => {});
    }
  });

  const register = async () => {
    try {
      swRegistration = await navigator.serviceWorker.register('./sw.js', {
        scope: './',
        updateViaCache: 'none'
      });
      lastCheckAt = Date.now();

      if (swRegistration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(swRegistration.waiting);
      }

      if (swRegistration.installing) {
        trackInstallingWorker(swRegistration.installing);
      }

      swRegistration.addEventListener('updatefound', () => {
        trackInstallingWorker(swRegistration.installing);
      });
    } catch (err) {
      console.error('Gagal mendaftarkan Service Worker:', err);
    }
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}
