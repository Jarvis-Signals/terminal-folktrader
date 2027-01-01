(() => {
  const LS_POS_KEY = "tf_portfolio_positions_v1";
  const LS_TX_KEY = "tf_portfolio_tx_v1";
  const LOT_SIZE = 100;

  const fmtNum = (n) => Math.round(Number(n) || 0).toLocaleString("id-ID");
  const fmtIDR = (n) => "Rp " + fmtNum(n);

  const REFRESH_MS = 60 * 1000;
  const TICKER_RE = /^(?:[A-Z]{4,5}|[A-Z]{4}-[WR])$/;
  // Data lama di localStorage bisa berisi karakter HTML
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  const state = {
    activeTab: "stockList",
    viewMode: "lot",
    sortKey: "marketValue",
    sortDir: "desc",
    positions: [],
    txHistory: [],
    refCode: "M66CAD38",
    onTransaction: null,
    fetchQuote: null
  };

  function loadLocalData() {
    try {
      const savedPos = JSON.parse(localStorage.getItem(LS_POS_KEY) || "null");
      const savedTx = JSON.parse(localStorage.getItem(LS_TX_KEY) || "null");
      state.txHistory = Array.isArray(savedTx) ? savedTx : [];
      // Posisi contoh versi lama: HUMI haircut 100% tanpa transaksi
      const hasHumiTx = state.txHistory.some((t) => t.ticker === "HUMI");
      state.positions = (Array.isArray(savedPos) ? savedPos : [])
        .filter((p) => hasHumiTx || !(p.ticker === "HUMI" && p.haircutPct === 100));
    } catch {
      state.positions = [];
      state.txHistory = [];
    }
    applySectors();
  }

  function saveLocalData() {
    localStorage.setItem(LS_POS_KEY, JSON.stringify(state.positions));
    localStorage.setItem(LS_TX_KEY, JSON.stringify(state.txHistory));
  }

  function applyLocalTransaction(payload) {
    const { ticker, type, lots, price, feePct = 0.15, sector: pickedSector = "", note = "" } = payload;
    const cleanTicker = ticker.trim().toUpperCase();
    const gross = lots * LOT_SIZE * price;
    const fee = gross * (feePct / 100);
    let realizedPnL = 0;

    const sector = state.stockInfo?.sectorOf(cleanTicker) || pickedSector;
    const idx = state.positions.findIndex((p) => p.ticker === cleanTicker);

    // Posisi yang sudah tersimpan tetap bisa dijual walau tickernya tidak valid
    if (idx === -1 && !TICKER_RE.test(cleanTicker)) {
      alert("Ticker tidak valid. Contoh: BBCA atau BBCA-W.");
      return false;
    }

    if (type === "BUY") {
      const totalBuy = gross + fee;
      if (idx === -1) {
        state.positions.push({
          ticker: cleanTicker,
          lots,
          avgPrice: totalBuy / (lots * LOT_SIZE),
          lastPrice: price,
          sector: sector || "Other",
          haircutPct: 0
        });
      } else {
        const cur = state.positions[idx];
        const prevCost = cur.lots * LOT_SIZE * cur.avgPrice;
        const newLots = cur.lots + lots;
        cur.avgPrice = (prevCost + totalBuy) / (newLots * LOT_SIZE);
        cur.lots = newLots;
        if (sector) cur.sector = sector;
      }
    } else if (type === "SELL") {
      if (idx === -1 || state.positions[idx].lots < lots) {
        alert(`Lot ${cleanTicker} tidak cukup untuk dijual. Dimiliki: ${state.positions[idx]?.lots || 0} lot.`);
        return false;
      }
      const cur = state.positions[idx];
      const netSell = gross - fee;
      const costBasis = lots * LOT_SIZE * cur.avgPrice;
      realizedPnL = Math.round(netSell - costBasis);
      cur.lots -= lots;
      if (cur.lots === 0) state.positions.splice(idx, 1);
    }

    state.txHistory.unshift({
      id: Date.now().toString(),
      ticker: cleanTicker,
      type,
      lots,
      price,
      sector,
      feePct,
      realizedPnL,
      note,
      createdAt: new Date().toISOString()
    });
    saveLocalData();
    return true;
  }

  // Hitung ulang satu ticker dari transaksinya (urut lama -> baru). null = ada SELL melebihi lot.
  function replayTicker(txs) {
    let lots = 0;
    let avgPrice = 0;
    let sector = "";
    for (const t of txs) {
      const gross = t.lots * LOT_SIZE * t.price;
      const fee = gross * ((t.feePct ?? 0.15) / 100);
      if (t.type === "BUY") {
        avgPrice = (lots * LOT_SIZE * avgPrice + gross + fee) / ((lots + t.lots) * LOT_SIZE);
        lots += t.lots;
        sector = t.sector || sector;
        t.realizedPnL = 0;
      } else {
        if (t.lots > lots) return null;
        t.realizedPnL = Math.round(gross - fee - t.lots * LOT_SIZE * avgPrice);
        lots -= t.lots;
      }
    }
    return { lots, avgPrice, sector };
  }

  function deleteTransaction(id) {
    const target = state.txHistory.find((t) => t.id === id);
    if (!target) return;
    const { ticker, type } = target;
    if (!confirm(`Hapus transaksi ${type} ${ticker} ${target.lots} lot? Posisi dan Realized P&L dihitung ulang.`)) return;

    // Salinan, agar data lama utuh bila penghapusan ditolak
    const remaining = state.txHistory.filter((t) => t.id !== id).map((t) => ({ ...t }));
    const result = replayTicker(remaining.filter((t) => t.ticker === ticker).reverse());
    if (!result) {
      alert(`Tidak bisa dihapus: transaksi SELL ${ticker} akan melebihi lot. Hapus transaksi SELL-nya dulu.`);
      return;
    }

    const old = state.positions.find((p) => p.ticker === ticker);
    state.positions = state.positions.filter((p) => p.ticker !== ticker);
    if (result.lots > 0) {
      state.positions.push({
        ticker,
        lots: result.lots,
        avgPrice: result.avgPrice,
        lastPrice: old?.lastPrice ?? target.price,
        sector: result.sector || old?.sector || "Other",
        haircutPct: old?.haircutPct || 0
      });
    }
    state.txHistory = remaining;
    saveLocalData();
    render();
    refreshLivePrices();
  }

  // Hapus seluruh histori beserta posisinya
  function clearHistory() {
    if (!confirm("Hapus SEMUA histori dan posisi portofolio di perangkat ini? Tidak bisa dibatalkan.")) return;
    state.positions = [];
    state.txHistory = [];
    state.priceStatus = "";
    saveLocalData();
    render();
  }

  const SECTOR_CACHE_KEY = "dti_pf_yahoo_sectors_v1";
  const SECTOR_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const YAHOO_SECTOR_MAP = {
    "financial services": "Keuangan",
    "financial": "Keuangan",
    "energy": "Energi",
    "basic materials": "Barang Baku",
    "industrials": "Industri",
    "consumer defensive": "Consumer",
    "consumer cyclical": "Consumer",
    "healthcare": "Kesehatan",
    "real estate": "Properti",
    "technology": "Teknologi",
    "communication services": "Infrastruktur",
    "utilities": "Infrastruktur"
  };

  function normalizeYahooSector(raw) {
    const clean = String(raw || "").trim();
    if (!clean) return "";
    return YAHOO_SECTOR_MAP[clean.toLowerCase()] || clean;
  }

  function loadSectorCache() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SECTOR_CACHE_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveSectorCache(cache) {
    try { localStorage.setItem(SECTOR_CACHE_KEY, JSON.stringify(cache)); } catch {}
  }

  // Sektor emiten mengikuti cache Yahoo Finance (quoteSummary) -> fallback IDX universe -> sektor lama
  function applySectors() {
    const cache = loadSectorCache();
    state.positions.forEach((p) => {
      const cached = cache[p.ticker];
      const yahooSec = cached && cached.sector ? normalizeYahooSector(cached.sector) : "";
      p.sector = yahooSec || state.stockInfo?.sectorOf(p.ticker) || p.sector;
    });
  }

  async function refreshYahooSectors() {
    const fetchSummary = state.stockInfo?.fetchSummary;
    if (typeof fetchSummary !== "function" || !state.positions.length) return false;
    const cache = loadSectorCache();
    const now = Date.now();
    const stale = state.positions.filter((p) => {
      const entry = cache[p.ticker];
      return !entry || !entry.sector || (now - (entry.ts || 0)) > SECTOR_CACHE_TTL_MS;
    });
    if (!stale.length) return false;
    let updated = false;
    await Promise.all(
      stale.map(async (p) => {
        try {
          const data = await fetchSummary(`${p.ticker}.JK`);
          const rawSec = data?.assetProfile?.sector || "";
          const mapped = normalizeYahooSector(rawSec);
          if (mapped) {
            cache[p.ticker] = { sector: mapped, ts: now };
            if (p.sector !== mapped) {
              p.sector = mapped;
              updated = true;
            }
          }
        } catch {
          // Biarkan fallback IDX universe / sektor yang ada
        }
      })
    );
    saveSectorCache(cache);
    return updated;
  }

  // Inisial tampil bila logo gagal dimuat
  function logoBadge(ticker) {
    const code = String(ticker).slice(0, 4).toUpperCase();
    const img = /^[A-Z]{4}$/.test(code)
      ? `<img src="https://assets.stockbit.com/logos/companies/${code}.png" alt="" loading="lazy" onerror="this.remove()">`
      : "";
    return `<div class="tf-ticker-badge">${esc(String(ticker).slice(0, 2))}${img}</div>`;
  }

  function enrichPositions() {
    return state.positions.map((p) => {
      const shares = p.lots * LOT_SIZE;
      const investedValue = shares * p.avgPrice;
      const marketValue = shares * (p.lastPrice ?? p.avgPrice);
      const unrealizedPnL = marketValue - investedValue;
      const unrealizedPct = investedValue > 0 ? (unrealizedPnL / investedValue) * 100 : 0;
      const haircutValue = marketValue * (1 - (p.haircutPct || 0) / 100);
      return { ...p, shares, investedValue, marketValue, unrealizedPnL, unrealizedPct, haircutValue };
    });
  }

  async function refreshLivePrices() {
    if (typeof state.fetchQuote !== "function" || !state.positions.length) return;
    const failed = [];
    await Promise.all(
      state.positions.map(async (p) => {
        try {
          const q = await state.fetchQuote(`${p.ticker}.JK`);
          if (q?.price > 0) {
            p.lastPrice = q.price;
            p.name = q.shortName || p.name;
          } else failed.push(p.ticker);
        } catch {
          failed.push(p.ticker);
        }
      })
    );
    const time = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    state.priceStatus = failed.length
      ? `Harga gagal diperbarui: ${failed.join(", ")}`
      : `Harga ${time} (Yahoo, bisa delay)`;
    await refreshYahooSectors();
    saveLocalData();
    render();
  }

  function handleTxSubmit(payload) {
    if (typeof state.onTransaction === "function") {
      return state.onTransaction(payload).then(() => render());
    }
    if (!applyLocalTransaction(payload)) return false;
    render();
    refreshLivePrices();
    return true;
  }

  function render() {
    const root = document.getElementById("folkPortfolioRoot");
    if (!root) return;

    const rows = enrichPositions().sort((a, b) => {
      const av = a[state.sortKey] ?? 0;
      const bv = b[state.sortKey] ?? 0;
      return state.sortDir === "asc" ? av - bv : bv - av;
    });

    const totalInvested = rows.reduce((s, r) => s + r.investedValue, 0);
    const totalMarket = rows.reduce((s, r) => s + r.marketValue, 0);
    const totalUnrealized = totalMarket - totalInvested;
    const totalUnrealizedPct = totalInvested > 0 ? (totalUnrealized / totalInvested) * 100 : 0;
    const totalRealized = state.txHistory.reduce((s, t) => s + (t.realizedPnL || 0), 0);
    const qtyLabel = state.viewMode === "lot" ? "Lot Balance" : "Shares Balance";

    const scrollX = [".tf-pf-table-wrap", ".tf-pf-tabs"].map((sel) => [sel, root.querySelector(sel)?.scrollLeft || 0]);

    root.innerHTML = `
      <div class="tf-pf-card">
        <div class="tf-pf-tabs">
          <button class="tf-pf-tab ${state.activeTab === "stockList" ? "is-active" : ""}" data-tab="stockList">Your Stocks</button>
          <button class="tf-pf-tab ${state.activeTab === "performance" ? "is-active" : ""}" data-tab="performance">Performance</button>
          <button class="tf-pf-tab ${state.activeTab === "gnl" ? "is-active" : ""}" data-tab="gnl">Gain/Loss</button>
          <button class="tf-pf-tab ${state.activeTab === "sectors" ? "is-active" : ""}" data-tab="sectors">Sectors</button>
        </div>

        <div class="tf-pf-toolbar">
          <div class="tf-pf-toolbar-left">
            <h3 class="tf-pf-title">${
              state.activeTab === "stockList" ? "Your Stocks" :
              state.activeTab === "performance" ? "Portfolio Performance" :
              state.activeTab === "gnl" ? "Realized Gain / Loss" : "Sector Allocation"
            }</h3>
            <span class="tf-sub">${state.priceStatus || ""}</span>
          </div>
          <div class="tf-pf-toolbar-right">
            ${state.activeTab === "stockList" ? `
              <div class="tf-switch">
                <button data-mode="lot" class="${state.viewMode === "lot" ? "is-active" : ""}">Lot</button>
                <button data-mode="shares" class="${state.viewMode === "shares" ? "is-active" : ""}">Shares</button>
              </div>
            ` : ""}
            <button id="tfBtnAddPos" class="tf-btn-add">+ Add Position</button>
          </div>
        </div>

        ${state.activeTab === "stockList" ? `
          <div class="tf-pf-table-wrap">
            <table class="tf-pf-table tf-pf-table--cards">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th data-sort="lastPrice">Last / Avg</th>
                  <th data-sort="lots">${qtyLabel}</th>
                  <th data-sort="marketValue">Market / Invested</th>
                  <th data-sort="unrealizedPnL">Unrealized P&L</th>
                  <th class="center">Actions</th>
                  <th class="center">Share</th>
                </tr>
              </thead>
              <tbody>
                ${rows.length === 0 ? `
                  <tr><td colspan="8" class="center" style="padding:32px;color:#8b949e;">Belum ada posisi. Klik <strong>+ Add Position</strong> untuk mulai.</td></tr>
                ` : rows.map((r) => {
                  const pnlClass = r.unrealizedPnL > 0 ? "tf-pos" : r.unrealizedPnL < 0 ? "tf-neg" : "tf-neu";
                  const sign = r.unrealizedPnL > 0 ? "+" : "";
                  const qty = state.viewMode === "lot" ? r.lots : r.shares;
                  return `
                    <tr>
                      <td data-label="">
                        <div class="tf-ticker-cell">
                          ${logoBadge(r.ticker)}
                          <div><strong>${esc(r.ticker)}</strong><span class="tf-sub">${esc(r.sector || "IDX")}</span></div>
                        </div>
                      </td>
                      <td data-label="Last / Avg"><span class="${pnlClass}">${fmtNum(r.lastPrice)}</span><span class="tf-sub">${fmtNum(r.avgPrice)}</span></td>
                      <td data-label="Saldo"><strong>${fmtNum(qty)}</strong><span class="tf-sub">${state.viewMode === "lot" ? `${fmtNum(r.shares)} lembar` : `${fmtNum(r.lots)} lot`}</span></td>
                      <td data-label="Market / Invested"><strong>${fmtNum(r.marketValue)}</strong><span class="tf-sub">${fmtNum(r.investedValue)}</span></td>
                      <td data-label="Unrealized P&L" class="${pnlClass}"><strong>${sign}${fmtNum(r.unrealizedPnL)}</strong><span class="tf-sub ${pnlClass}">${sign}${r.unrealizedPct.toFixed(2)}%</span></td>
                      <td data-label="" class="center">
                        <div class="tf-act-group">
                          <button class="tf-btn-sm tf-btn-sell" data-sell="${esc(r.ticker)}">Sell</button>
                          <button class="tf-btn-sm tf-btn-buy" data-buy="${esc(r.ticker)}">Buy</button>
                        </div>
                      </td>
                      <td data-label="" class="center"><button class="tf-btn-sm tf-btn-share" data-share="${esc(r.ticker)}">Share</button></td>
                    </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        ` : ""}

        ${state.activeTab === "performance" ? `
          <div class="tf-pf-kpi-grid">
            <div class="tf-pf-kpi"><span>Total Market Value</span><strong>${fmtIDR(totalMarket)}</strong></div>
            <div class="tf-pf-kpi"><span>Total Invested</span><strong>${fmtIDR(totalInvested)}</strong></div>
            <div class="tf-pf-kpi"><span>Unrealized P&L</span><strong class="${totalUnrealized >= 0 ? "tf-pos" : "tf-neg"}">${totalUnrealized >= 0 ? "+" : ""}${fmtIDR(totalUnrealized)} (${totalUnrealizedPct.toFixed(2)}%)</strong></div>
            <div class="tf-pf-kpi"><span>Total Realized P&L</span><strong class="${totalRealized >= 0 ? "tf-pos" : "tf-neg"}">${totalRealized >= 0 ? "+" : ""}${fmtIDR(totalRealized)}</strong></div>
          </div>
        ` : ""}

        ${state.activeTab === "gnl" ? `
          <div class="tf-pf-table-wrap">
            <table class="tf-pf-table tf-pf-table--cards">
              <thead><tr><th>Ticker</th><th>Type</th><th>Lots</th><th>Price</th><th>Realized P&L</th><th>Date</th><th class="center">Hapus</th></tr></thead>
              <tbody>
                ${state.txHistory.length === 0 ? `
                  <tr><td colspan="7" class="center" style="padding:28px;color:#8b949e;">Belum ada riwayat transaksi.</td></tr>
                ` : state.txHistory.map((tx) => `
                  <tr>
                    <td data-label=""><strong>${esc(tx.ticker)}</strong></td>
                    <td data-label="Tipe" class="${tx.type === "BUY" ? "tf-pos" : "tf-neg"}">${tx.type}</td>
                    <td data-label="Lot">${tx.lots}</td>
                    <td data-label="Harga">${fmtNum(tx.price)}</td>
                    <td data-label="Realized P&L" class="${tx.realizedPnL > 0 ? "tf-pos" : tx.realizedPnL < 0 ? "tf-neg" : "tf-neu"}">${tx.type === "SELL" ? fmtIDR(tx.realizedPnL) : "-"}</td>
                    <td data-label="Tanggal">${new Date(tx.createdAt).toLocaleDateString("id-ID")}</td>
                    <td data-label="" class="center"><button class="tf-btn-sm tf-btn-sell" data-del="${esc(tx.id)}">Hapus</button></td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>
          ${state.txHistory.length ? `<div style="padding:12px;text-align:right;"><button class="tf-btn-sm tf-btn-sell" id="tfBtnClear">Hapus Semua Histori</button></div>` : ""}
        ` : ""}

        ${state.activeTab === "sectors" ? (() => {
          const map = {};
          rows.forEach((r) => { map[r.sector || "Other"] = (map[r.sector || "Other"] || 0) + r.marketValue; });
          const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
          return `
            <div class="tf-sector-bar-wrap">
              ${entries.length === 0 ? `<div style="color:#8b949e;text-align:center;">Tidak ada data sektor.</div>` :
                entries.map(([sec, val]) => {
                  const pct = totalMarket > 0 ? (val / totalMarket) * 100 : 0;
                  return `
                    <div class="tf-sector-row">
                      <div class="tf-sector-meta"><strong>${esc(sec)}</strong><span>${fmtIDR(val)} (${pct.toFixed(1)}%)</span></div>
                      <div class="tf-sector-track"><div class="tf-sector-fill" style="width:${pct}%"></div></div>
                    </div>`;
                }).join("")}
            </div>`;
        })() : ""}
      </div>`;

    scrollX.forEach(([sel, x]) => { const el = root.querySelector(sel); if (el) el.scrollLeft = x; });

    root.querySelectorAll(".tf-pf-tab").forEach((b) => { b.onclick = () => { state.activeTab = b.dataset.tab; render(); }; });
    root.querySelectorAll(".tf-switch button").forEach((b) => { b.onclick = () => { state.viewMode = b.dataset.mode; render(); }; });
    root.querySelectorAll("th[data-sort]").forEach((th) => {
      th.onclick = () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        else { state.sortKey = key; state.sortDir = "desc"; }
        render();
      };
    });

    root.querySelector("#tfBtnAddPos")?.addEventListener("click", () => {
      window.FolkPortfolioUI.openTxModal({ type: "BUY", onSubmit: handleTxSubmit });
    });
    root.querySelectorAll("[data-del]").forEach((b) => { b.onclick = () => deleteTransaction(b.dataset.del); });
    root.querySelector("#tfBtnClear")?.addEventListener("click", clearHistory);
    root.querySelectorAll("[data-buy]").forEach((b) => {
      b.onclick = () => {
        const p = rows.find((x) => x.ticker === b.dataset.buy);
        window.FolkPortfolioUI.openTxModal({ type: "BUY", ticker: p.ticker, price: p.lastPrice, lots: 1, sector: p.sector, onSubmit: handleTxSubmit });
      };
    });
    root.querySelectorAll("[data-sell]").forEach((b) => {
      b.onclick = () => {
        const p = rows.find((x) => x.ticker === b.dataset.sell);
        window.FolkPortfolioUI.openTxModal({ type: "SELL", ticker: p.ticker, price: p.lastPrice, lots: p.lots, sector: p.sector, onSubmit: handleTxSubmit });
      };
    });
    root.querySelectorAll("[data-share]").forEach((b) => {
      b.onclick = () => {
        const p = rows.find((x) => x.ticker === b.dataset.share);
        window.FolkPortfolioUI.openShareModal({
          ticker: p.ticker,
          name: p.name,
          sector: p.sector,
          logoUrl: state.stockInfo?.logoProxyUrl?.(p.ticker.slice(0, 4)),
          viewMode: state.viewMode,
          avgPrice: p.avgPrice,
          lastPrice: p.lastPrice,
          lots: p.lots,
          pnlPct: p.unrealizedPct,
          theme: "bull-metal"
        });
      };
    });
  }

  window.FolkPortfolioView = {
    init(options = {}) {
      Object.assign(state, options);
      loadLocalData();
      render();
      refreshLivePrices();
    },
    refresh: refreshLivePrices,
    setStockInfo(stockInfo) {
      state.stockInfo = stockInfo;
      applySectors();
      render();
    },
    setQuoteSource(fetchQuote) {
      state.fetchQuote = fetchQuote;
      refreshLivePrices();
      setInterval(() => { if (!document.hidden) refreshLivePrices(); }, REFRESH_MS);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshLivePrices(); });
    }
  };

  // Sinkron antar tab agar refresh harga tidak menimpa transaksi dari tab lain
  window.addEventListener("storage", () => {
    loadLocalData();
    render();
  });
})();
