/**
 * Folk Trader Terminal — Portfolio Modals
 * - Record Transaction Modal (BUY / SELL)
 * - Share Portfolio Modal (720x720 Canvas + 6-Theme Carousel)
 *
 * Compatible with window.FolkPortfolioUI API used by shared/js/portfolio-view.js
 */
(function () {
  if (window.FolkPortfolioUI && window.FolkPortfolioUI.__shareCardV2) return;

  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
  const fmtIDR = (n) => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');

  const SHARE_THEMES = [
    { id: 'chart-metal', label: 'Chart Metal', dark: true, accent: '#38bdf8', bg1: '#0f172a', bg2: '#1e293b', motif: 'chart' },
    { id: 'chart-paper', label: 'Chart Paper', dark: false, accent: '#007DFE', bg1: '#fcfbf7', bg2: '#f1ede3', motif: 'chart' },
    { id: 'bull-metal', label: 'Bull Metal', dark: true, accent: '#10b981', bg1: '#0b192c', bg2: '#0f3d3e', motif: 'bull' },
    { id: 'bull-paper', label: 'Bull Paper', dark: false, accent: '#059669', bg1: '#f4fbf7', bg2: '#e2f5ea', motif: 'bull' },
    { id: 'bear-metal', label: 'Bear Metal', dark: true, accent: '#f43f5e', bg1: '#1a0f14', bg2: '#3f1522', motif: 'bear' },
    { id: 'bear-paper', label: 'Bear Paper', dark: false, accent: '#e11d48', bg1: '#fdf5f6', bg2: '#f9e3e7', motif: 'bear' }
  ];

  let currentTxType = 'BUY';
  let currentTxCallback = null;
  let currentShareData = null;
  let selectedTheme = 'bull-metal';
  let carouselPage = 0;
  let initialized = false;

  function notify(msg) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg);
      return;
    }
    const toast = document.getElementById('toast');
    if (toast) {
      toast.textContent = msg;
      toast.classList.add('show');
      clearTimeout(toast._tfTimer);
      toast._tfTimer = setTimeout(() => toast.classList.remove('show'), 2500);
    }
  }

  function ensureModalDOM() {
    if (!document.getElementById('tfTxModal')) {
      const txWrap = document.createElement('div');
      txWrap.innerHTML = `
        <div id="tfTxModal" class="tf-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="tfTxTitle">
          <div class="tf-modal">
            <div class="tf-modal-header">
              <h3 class="tf-modal-title" id="tfTxTitle">RECORD TRANSACTION</h3>
              <button type="button" class="tf-close-btn" data-close="tfTxModal" aria-label="Tutup">&times;</button>
            </div>
            <form id="tfTxForm" class="tf-modal-body">
              <div class="tf-seg">
                <button type="button" id="tfTabBuy" class="active-buy">BUY</button>
                <button type="button" id="tfTabSell">SELL</button>
              </div>
              <div class="tf-grid-2">
                <div class="tf-field">
                  <label for="tfTicker">Ticker (IDX)</label>
                  <input id="tfTicker" type="text" placeholder="Contoh: BBCA" maxlength="6" required />
                </div>
                <div class="tf-field">
                  <label for="tfSector">Sector</label>
                  <select id="tfSector">
                    <option value="Other">Pilih sektor</option>
                    <option value="Keuangan">Keuangan</option>
                    <option value="Energi">Energi</option>
                    <option value="Barang Baku">Barang Baku</option>
                    <option value="Industri">Industri</option>
                    <option value="Consumer">Consumer</option>
                    <option value="Kesehatan">Kesehatan</option>
                    <option value="Properti">Properti</option>
                    <option value="Teknologi">Teknologi</option>
                    <option value="Infrastruktur">Infrastruktur</option>
                    <option value="Other">Lainnya</option>
                  </select>
                </div>
              </div>
              <div class="tf-grid-2">
                <div class="tf-field">
                  <label for="tfLots">Lots (1 Lot = 100)</label>
                  <input id="tfLots" type="number" min="1" step="1" value="1" required />
                </div>
                <div class="tf-field">
                  <label for="tfPrice">Price (Rp)</label>
                  <input id="tfPrice" type="number" min="1" step="1" placeholder="Contoh: 1000" required />
                </div>
              </div>
              <div class="tf-grid-2">
                <div class="tf-field">
                  <label for="tfFee">Fee (%)</label>
                  <input id="tfFee" type="number" min="0" max="5" step="0.01" value="0.15" />
                </div>
                <div class="tf-field">
                  <label for="tfNote">Note (Optional)</label>
                  <input id="tfNote" type="text" placeholder="Breakout MA20" />
                </div>
              </div>
              <div class="tf-summary">
                <div class="tf-summary-row"><span>Gross Value</span><strong id="tfSumGross">Rp 0</strong></div>
                <div class="tf-summary-row"><span>Est. Fee</span><strong id="tfSumFee">Rp 0</strong></div>
                <div class="tf-summary-row"><span>Net Total</span><strong id="tfSumNet">Rp 0</strong></div>
              </div>
              <button type="submit" id="tfSubmitBtn" class="tf-btn-primary is-buy">SAVE BUY TRANSACTION</button>
            </form>
          </div>
        </div>`;
      document.body.appendChild(txWrap.firstElementChild);
    }

    if (!document.getElementById('shareModal')) {
      const shareWrap = document.createElement('div');
      shareWrap.innerHTML = `
        <div id="shareModal" class="ant-modal-mask" role="dialog" aria-modal="true" aria-labelledby="shareModalTitle">
          <div class="ant-modal-content">
            <button type="button" class="ant-modal-close" id="closeModalBtn" aria-label="Close">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M13 1L1 13M1 1L13 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>
              </svg>
            </button>

            <div class="share-modal-inner">
              <h5 id="shareModalTitle" class="share-modal-title">Share Portfolio</h5>

              <div class="share-preview-box">
                <img id="sharePreviewImg" alt="Portfolio bull-metal share" class="share-preview-img" />
              </div>

              <div class="share-theme-section">
                <h2 class="share-theme-heading">Choose Theme</h2>

                <div class="slick-viewport">
                  <div class="slick-track-custom" id="themeTrack">
                    <div class="slick-page" id="themePage0"></div>
                    <div class="slick-page" id="themePage1"></div>
                  </div>
                </div>

                <ul class="slick-dots-custom" id="themeDots">
                  <li class="slick-active"><button type="button" data-page="0">1</button></li>
                  <li><button type="button" data-page="1">2</button></li>
                </ul>

                <div class="share-save-wrap">
                  <button type="button" id="saveImageBtn" class="share-save-btn">
                    <svg width="18" height="18" viewBox="0 0 19 19" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M1.73047 14.0156V16.0156C1.73047 16.5461 1.94118 17.0548 2.31626 17.4298C2.69133 17.8049 3.20004 18.0156 3.73047 18.0156H15.7305C16.2609 18.0156 16.7696 17.8049 17.1447 17.4298C17.5198 17.0548 17.7305 16.5461 17.7305 16.0156V14.0156M4.73047 8.01562L9.73047 13.0156M9.73047 13.0156L14.7305 8.01562M9.73047 13.0156V1.01562" stroke="#FFFFFF" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path>
                    </svg>
                    <span>Save Image</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>`;
      document.body.appendChild(shareWrap.firstElementChild);
    }
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('is-open', 'open');
  }

  function drawShareCardCanvas(theme, stockItem, isThumb = false) {
    const w = isThumb ? 180 : 720;
    const h = isThumb ? 180 : 720;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, theme.bg1);
    grad.addColorStop(1, theme.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalAlpha = theme.dark ? 0.14 : 0.22;
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = isThumb ? 1.5 : 3;

    if (theme.motif === 'chart') {
      for (let i = 1; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(0, (h / 6) * i);
        ctx.lineTo(w, (h / 6) * i);
        ctx.stroke();
      }
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = isThumb ? 4 : 10;
      ctx.beginPath();
      ctx.moveTo(w * 0.08, h * 0.78);
      ctx.lineTo(w * 0.3, h * 0.62);
      ctx.lineTo(w * 0.5, h * 0.68);
      ctx.lineTo(w * 0.72, h * 0.38);
      ctx.lineTo(w * 0.92, h * 0.24);
      ctx.stroke();
    } else if (theme.motif === 'bull') {
      ctx.fillStyle = theme.accent;
      ctx.beginPath();
      ctx.arc(w * 0.85, h * 0.18, w * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.moveTo(w * 0.52, h * 0.82);
      ctx.lineTo(w * 0.78, h * 0.44);
      ctx.lineTo(w * 0.94, h * 0.6);
      ctx.lineTo(w * 0.94, h * 0.82);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillStyle = theme.accent;
      ctx.beginPath();
      ctx.arc(w * 0.85, h * 0.82, w * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.moveTo(w * 0.52, h * 0.28);
      ctx.lineTo(w * 0.75, h * 0.58);
      ctx.lineTo(w * 0.94, h * 0.38);
      ctx.lineTo(w * 0.94, h * 0.72);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    if (isThumb) {
      ctx.fillStyle = theme.dark ? '#ffffff' : '#1e293b';
      ctx.font = '700 18px Inter, sans-serif';
      ctx.fillText(theme.motif.toUpperCase(), 16, 36);
      ctx.fillStyle = theme.accent;
      ctx.fillRect(16, 46, 38, 4);
      return canvas;
    }

    const r = stockItem || {};
    const ticker = String(r.ticker || 'IDX').toUpperCase();
    const sector = r.sector || r.name || 'IDX Stock';
    const avgPrice = Number(r.avgPrice) || 0;
    const lastPrice = Number(r.lastPrice) || avgPrice;
    const lots = Number(r.lots) || 0;
    const pnlPct = Number(r.pnlPct) || 0;
    const pnlSign = pnlPct > 0 ? '+' : '';
    const pnlPctStr = pnlPct === 0 ? '0%' : `${pnlSign}${pnlPct.toFixed(2)}%`;

    const textMain = theme.dark ? '#ffffff' : '#1e293b';
    const textSub = theme.dark ? 'rgba(255,255,255,0.68)' : '#64748b';

    // Brand Pill
    ctx.fillStyle = theme.dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.06)';
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(48, 48, 178, 46, 23);
    } else {
      ctx.rect(48, 48, 178, 46);
    }
    ctx.fill();
    ctx.fillStyle = textMain;
    ctx.font = '700 22px Inter, sans-serif';
    ctx.fillText('Folk Trader', 74, 79);
    if (r.logoImg) {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(w - 104, 104, 56, 0, Math.PI * 2);
      ctx.fill();
      ctx.clip();
      ctx.drawImage(r.logoImg, w - 148, 60, 88, 88);
      ctx.restore();
      ctx.fillStyle = textMain;
    }

    // Stock Info
    ctx.fillStyle = textMain;
    ctx.font = '800 68px Inter, sans-serif';
    ctx.fillText(ticker, 48, 198);

    ctx.fillStyle = textSub;
    ctx.font = '500 24px Inter, sans-serif';
    ctx.fillText(r.name || sector, 48, 238, 624);

    // Unrealized P&L
    ctx.fillStyle = textSub;
    ctx.font = '600 22px Inter, sans-serif';
    ctx.fillText('Unrealized P&L', 48, 330);

    ctx.fillStyle = theme.accent;
    ctx.font = '800 84px Inter, sans-serif';
    ctx.fillText(pnlPctStr, 48, 418);

    // Stats Grid
    const qtyText = r.viewMode === 'shares' ? `${fmt(lots * 100)} Shares` : `${fmt(lots)} Lot`;
    const stats = [
      ['Last Price', `Rp ${fmt(lastPrice)}`],
      ['Avg. Price', `Rp ${fmt(avgPrice)}`],
      ['Position', qtyText]
    ];
    stats.forEach(([label, val], idx) => {
      const x = 48 + idx * 212;
      ctx.fillStyle = textSub;
      ctx.font = '500 20px Inter, sans-serif';
      ctx.fillText(label, x, 535);
      ctx.fillStyle = textMain;
      ctx.font = '700 30px Inter, sans-serif';
      ctx.fillText(val, x, 578);
    });

    // Footer
    ctx.strokeStyle = theme.dark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.1)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(48, 635);
    ctx.lineTo(w - 48, 635);
    ctx.stroke();

    ctx.fillStyle = textSub;
    ctx.font = '500 18px Inter, sans-serif';
    ctx.fillText(
      'Shared from Folk Trader Portfolio',
      48,
      678
    );
    ctx.fillStyle = theme.accent;
    ctx.font = '700 18px Inter, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(theme.id.toUpperCase(), w - 48, 678);
    ctx.textAlign = 'left';

    return canvas;
  }

  function renderThemeCarousel() {
    const p0 = document.getElementById('themePage0');
    const p1 = document.getElementById('themePage1');
    if (!p0 || !p1) return;
    p0.innerHTML = '';
    p1.innerHTML = '';

    SHARE_THEMES.forEach((theme, idx) => {
      const thumbCanvas = drawShareCardCanvas(theme, currentShareData, true);
      const div = document.createElement('div');
      div.className = `theme-thumb ${selectedTheme === theme.id ? 'selected' : ''}`;
      div.innerHTML = `
        <img src="${thumbCanvas.toDataURL('image/png')}" alt="Theme ${theme.id}" />
        ${selectedTheme === theme.id ? '<div class="theme-check">✓</div>' : ''}
      `;
      div.addEventListener('click', () => {
        selectedTheme = theme.id;
        renderThemeCarousel();
        updateSharePreview();
      });
      (idx < 3 ? p0 : p1).appendChild(div);
    });

    const track = document.getElementById('themeTrack');
    if (track) track.style.transform = `translateX(-${carouselPage * 50}%)`;
    document.querySelectorAll('#themeDots li').forEach((li, idx) => {
      li.classList.toggle('slick-active', idx === carouselPage);
    });
  }

  function updateSharePreview() {
    const theme = SHARE_THEMES.find((t) => t.id === selectedTheme) || SHARE_THEMES[2];
    const canvas = drawShareCardCanvas(theme, currentShareData, false);
    const previewImg = document.getElementById('sharePreviewImg');
    if (previewImg) {
      previewImg.alt = `Portfolio ${theme.id} share`;
      previewImg.src = canvas.toDataURL('image/png');
    }
  }

  function init() {
    if (initialized) return;
    initialized = true;
    ensureModalDOM();

    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.tf-modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg) bg.classList.remove('is-open');
      });
    });

    document.getElementById('closeModalBtn')?.addEventListener('click', () => closeModal('shareModal'));
    document.getElementById('shareModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'shareModal') closeModal('shareModal');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeModal('tfTxModal');
        closeModal('shareModal');
      }
    });

    const tabBuy = document.getElementById('tfTabBuy');
    const tabSell = document.getElementById('tfTabSell');
    const submitBtn = document.getElementById('tfSubmitBtn');
    const fLots = document.getElementById('tfLots');
    const fPrice = document.getElementById('tfPrice');
    const fFee = document.getElementById('tfFee');
    const fTicker = document.getElementById('tfTicker');
    const fSector = document.getElementById('tfSector');
    const fNote = document.getElementById('tfNote');

    function updateSummary() {
      const lots = Math.max(0, Number(fLots.value) || 0);
      const price = Math.max(0, Number(fPrice.value) || 0);
      const feePct = Math.max(0, Number(fFee.value) || 0);
      const gross = lots * 100 * price;
      const fee = gross * (feePct / 100);
      const net = currentTxType === 'BUY' ? gross + fee : Math.max(0, gross - fee);
      document.getElementById('tfSumGross').textContent = fmtIDR(gross);
      document.getElementById('tfSumFee').textContent = fmtIDR(fee);
      document.getElementById('tfSumNet').textContent = fmtIDR(net);
    }

    function setTxType(type) {
      currentTxType = type;
      tabBuy.classList.toggle('active-buy', type === 'BUY');
      tabSell.classList.toggle('active-sell', type === 'SELL');
      submitBtn.classList.toggle('is-buy', type === 'BUY');
      submitBtn.classList.toggle('is-sell', type === 'SELL');
      submitBtn.textContent = type === 'BUY' ? 'SAVE BUY TRANSACTION' : 'SAVE SELL TRANSACTION';
      if (type === 'BUY' && fFee.value === '0.25') fFee.value = '0.15';
      if (type === 'SELL' && fFee.value === '0.15') fFee.value = '0.25';
      updateSummary();
    }

    tabBuy.addEventListener('click', () => setTxType('BUY'));
    tabSell.addEventListener('click', () => setTxType('SELL'));
    [fLots, fPrice, fFee].forEach((el) => el.addEventListener('input', updateSummary));

    document.getElementById('tfTxForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const payload = {
        type: currentTxType,
        ticker: fTicker.value.trim().toUpperCase(),
        sector: fSector.value || 'Other',
        lots: Math.max(1, parseInt(fLots.value, 10) || 1),
        price: Math.max(1, parseFloat(fPrice.value) || 0),
        feePct: Math.max(0, parseFloat(fFee.value) || 0),
        note: fNote.value.trim()
      };
      if (typeof currentTxCallback === 'function') {
        const res = currentTxCallback(payload);
        if (res && typeof res.then === 'function') {
          res.then((ok) => {
            if (ok !== false) {
              closeModal('tfTxModal');
              notify(`Transaksi ${payload.type} ${payload.ticker} disimpan`);
            }
          });
        } else if (res !== false) {
          closeModal('tfTxModal');
          notify(`Transaksi ${payload.type} ${payload.ticker} disimpan`);
        }
      }
    });

    document.querySelectorAll('#themeDots button').forEach((btn) => {
      btn.addEventListener('click', () => {
        carouselPage = Number(btn.dataset.page);
        const track = document.getElementById('themeTrack');
        if (track) track.style.transform = `translateX(-${carouselPage * 50}%)`;
        document.querySelectorAll('#themeDots li').forEach((li, idx) => {
          li.classList.toggle('slick-active', idx === carouselPage);
        });
      });
    });

    document.getElementById('saveImageBtn')?.addEventListener('click', () => {
      if (!currentShareData) return;
      const theme = SHARE_THEMES.find((t) => t.id === selectedTheme) || SHARE_THEMES[2];
      const canvas = drawShareCardCanvas(theme, currentShareData, false);
      const link = document.createElement('a');
      link.download = `portfolio-${String(currentShareData.ticker || 'idx').toLowerCase()}-${theme.id}.png`;
      link.href = canvas.toDataURL('image/png');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      notify(`Saved ${link.download}`);
    });

    window.FolkPortfolioUI.__setTxType = setTxType;
  }

  window.FolkPortfolioUI = {
    __shareCardV2: true,
    openTxModal({ type = 'BUY', ticker = '', price = '', lots = 1, sector = 'Other', onSubmit }) {
      init();
      currentTxCallback = onSubmit;
      const fTicker = document.getElementById('tfTicker');
      const fPrice = document.getElementById('tfPrice');
      const fLots = document.getElementById('tfLots');
      const fSector = document.getElementById('tfSector');
      const fNote = document.getElementById('tfNote');
      fTicker.value = ticker;
      fPrice.value = price || '';
      fLots.value = lots || 1;
      fSector.value = sector || 'Other';
      fSector.disabled = false;
      fTicker.dispatchEvent(new Event('input', { bubbles: true }));
      fNote.value = '';
      if (typeof window.FolkPortfolioUI.__setTxType === 'function') {
        window.FolkPortfolioUI.__setTxType(type);
      }
      document.getElementById('tfTxModal').classList.add('is-open');
      setTimeout(() => (ticker ? fLots : fTicker).focus(), 50);
    },
    openShareModal(data = {}) {
      init();
      currentShareData = data;
      const requested = data.theme || 'bull-metal';
      selectedTheme = SHARE_THEMES.some((t) => t.id === requested) ? requested : 'bull-metal';
      carouselPage = SHARE_THEMES.findIndex((t) => t.id === selectedTheme) >= 3 ? 1 : 0;
      renderThemeCarousel();
      updateSharePreview();
      document.getElementById('shareModal').classList.add('open');
      // Logo menyusul; kartu tetap bisa dipakai bila logo gagal dimuat
      if (data.logoUrl) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (currentShareData !== data) return;
          data.logoImg = img;
          updateSharePreview();
        };
        img.src = data.logoUrl;
      }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
