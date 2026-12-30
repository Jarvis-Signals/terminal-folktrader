(() => {
  const fmtIDR = (n) => "Rp " + Math.round(Number(n) || 0).toLocaleString("id-ID");

  let txType = "BUY";
  let onSubmitCallback = null;
  let shareState = {
    ticker: "HUMI",
    avgPrice: 75,
    lastPrice: 75,
    lots: 1,
    pnlPct: 0,
    theme: "terminal",
    refCode: "M66CAD38"
  };

  const openModal = (id) => document.getElementById(id)?.classList.add("is-open");
  const closeModal = (id) => document.getElementById(id)?.classList.remove("is-open");

  document.addEventListener("click", (e) => {
    const closeBtn = e.target.closest(".tf-close-btn");
    if (closeBtn) closeModal(closeBtn.dataset.close);
    if (e.target.classList.contains("tf-modal-backdrop")) e.target.classList.remove("is-open");
  });

  function getEls() {
    return {
      ticker: document.getElementById("tfTicker"),
      sector: document.getElementById("tfSector"),
      lots: document.getElementById("tfLots"),
      price: document.getElementById("tfPrice"),
      fee: document.getElementById("tfFee"),
      note: document.getElementById("tfNote"),
      tabBuy: document.getElementById("tfTabBuy"),
      tabSell: document.getElementById("tfTabSell"),
      submit: document.getElementById("tfSubmitBtn"),
      title: document.getElementById("tfTxTitle"),
      gross: document.getElementById("tfSumGross"),
      feeVal: document.getElementById("tfSumFee"),
      net: document.getElementById("tfSumNet"),
    };
  }

  function updateSummary() {
    const els = getEls();
    if (!els.lots) return;
    const lots = Number(els.lots.value) || 0;
    const price = Number(els.price.value) || 0;
    const feePct = Number(els.fee.value) || 0;
    const gross = lots * 100 * price;
    const fee = gross * (feePct / 100);
    const net = txType === "BUY" ? gross + fee : gross - fee;
    els.gross.textContent = fmtIDR(gross);
    els.feeVal.textContent = fmtIDR(fee);
    els.net.textContent = fmtIDR(net);
  }

  function setTxType(type) {
    txType = type;
    const els = getEls();
    if (!els.tabBuy) return;
    const isBuy = type === "BUY";
    els.tabBuy.className = isBuy ? "active-buy" : "";
    els.tabSell.className = !isBuy ? "active-sell" : "";
    els.fee.value = isBuy ? "0.15" : "0.25";
    els.submit.textContent = `SAVE ${type} TRANSACTION`;
    els.submit.className = `tf-btn-primary ${isBuy ? "is-buy" : "is-sell"}`;
    updateSummary();
  }

  document.addEventListener("DOMContentLoaded", () => {
    const els = getEls();
    if (els.tabBuy) els.tabBuy.addEventListener("click", () => setTxType("BUY"));
    if (els.tabSell) els.tabSell.addEventListener("click", () => setTxType("SELL"));
    [els.lots, els.price, els.fee].forEach((input) => input?.addEventListener("input", updateSummary));

    document.getElementById("tfTxForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        ticker: els.ticker.value.trim().toUpperCase(),
        type: txType,
        lots: Number(els.lots.value),
        price: Number(els.price.value),
        feePct: Number(els.fee.value),
        sector: els.sector.value,
        note: els.note.value.trim()
      };
      if (typeof onSubmitCallback === "function" && (await onSubmitCallback(payload)) === false) return;
      closeModal("tfTxModal");
    });

    document.querySelectorAll("#tfThemePicker .tf-theme-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#tfThemePicker .tf-theme-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        shareState.theme = btn.dataset.theme;
        renderShareCard();
      });
    });

    document.getElementById("tfDownloadPng")?.addEventListener("click", () => {
      const canvas = document.getElementById("tfShareCanvas");
      if (!canvas) return;
      const a = document.createElement("a");
      a.download = `folk-trader-${shareState.ticker}-${shareState.theme}.png`;
      a.href = canvas.toDataURL("image/png");
      a.click();
    });
  });

  const THEMES = {
    terminal: { bg1: "#0b0f14", bg2: "#16202e", accent: "#007dfe", grid: "rgba(255,255,255,0.04)", label: "#8b949e", text: "#e6edf3" },
    bull:     { bg1: "#041a12", bg2: "#0a2e20", accent: "#00c076", grid: "rgba(0,192,118,0.08)", label: "#7fd6b2", text: "#ecfdf5" },
    bear:     { bg1: "#1f090e", bg2: "#341019", accent: "#f6465d", grid: "rgba(246,70,93,0.08)", label: "#f3a2ae", text: "#fff1f2" },
    gold:     { bg1: "#17140d", bg2: "#2a2314", accent: "#f0b90b", grid: "rgba(240,185,11,0.07)", label: "#d6be7a", text: "#fef9e7" }
  };

  function renderShareCard() {
    const canvas = document.getElementById("tfShareCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width, h = canvas.height;
    const t = THEMES[shareState.theme] || THEMES.terminal;

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, t.bg1);
    grad.addColorStop(1, t.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = t.grid;
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 36) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 36) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    ctx.fillStyle = t.accent;
    ctx.fillRect(0, 0, w, 6);

    ctx.fillStyle = t.text;
    ctx.font = "700 20px monospace";
    ctx.fillText("FOLK TRADER TERMINAL", 40, 56);
    ctx.fillStyle = t.label;
    ctx.font = "500 14px monospace";
    ctx.fillText("PORTFOLIO SNAPSHOT", 40, 80);

    ctx.fillStyle = t.text;
    ctx.font = "700 54px monospace";
    ctx.fillText(shareState.ticker, 40, 170);

    const sign = shareState.pnlPct > 0 ? "+" : "";
    const pnlColor = shareState.pnlPct > 0 ? "#00c076" : shareState.pnlPct < 0 ? "#f6465d" : "#f0b90b";
    ctx.fillStyle = pnlColor;
    ctx.font = "700 64px monospace";
    ctx.fillText(`${sign}${Number(shareState.pnlPct).toFixed(2)}%`, 40, 250);

    const cols = [
      { label: "AVG PRICE", val: fmtIDR(shareState.avgPrice) },
      { label: "LAST PRICE", val: fmtIDR(shareState.lastPrice) },
      { label: "POSITION", val: `${shareState.lots} LOT` },
    ];
    cols.forEach((c, idx) => {
      const x = 40 + idx * 215;
      ctx.fillStyle = t.label;
      ctx.font = "600 13px monospace";
      ctx.fillText(c.label, x, 315);
      ctx.fillStyle = t.text;
      ctx.font = "700 22px monospace";
      ctx.fillText(c.val, x, 346);
    });

    ctx.strokeStyle = t.grid;
    ctx.beginPath(); ctx.moveTo(40, 372); ctx.lineTo(w - 40, 372); ctx.stroke();
    ctx.fillStyle = t.label;
    ctx.font = "500 13px monospace";
    ctx.fillText(`REF: ${shareState.refCode}`, 40, 398);
    ctx.fillText(new Date().toLocaleDateString("id-ID"), w - 140, 398);
  }

  window.FolkPortfolioUI = {
    openTxModal({ type = "BUY", ticker = "", price = "", lots = 1, sector = "", onSubmit } = {}) {
      onSubmitCallback = onSubmit || null;
      const els = getEls();
      els.ticker.value = ticker;
      els.price.value = price;
      els.lots.value = lots;
      els.sector.value = sector;
      els.title.textContent = ticker ? `${type} ${ticker}` : "ADD POSITION";
      setTxType(type);
      openModal("tfTxModal");
    },
    openShareModal(data = {}) {
      shareState = { ...shareState, ...data };
      renderShareCard();
      openModal("tfShareModal");
    }
  };
})();
