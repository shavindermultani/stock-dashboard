/*
 * app.js — watchlist state, rendering, charts. Each symbol renders as a full
 * section (chart + data table + news) in a vertical stack. Data comes from
 * DataSource.getQuote (async): live Alpha Vantage when a key is set, otherwise
 * deterministic mock. Sections render a shell immediately, then fill in.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "watchlist.tickers.v1";
  const THEME_KEY = "watchlist.theme.v1";
  const LABEL_KEY = "watchlist.apikey.label.v1"; // username for the Apple Passwords entry
  const DEFAULT_LABEL = "alphavantage";
  const DEFAULT_TICKERS = ["AAPL", "NVDA", "MSFT", "TSLA"];

  const els = {
    stack: document.getElementById("stack"),
    empty: document.getElementById("empty"),
    suggestions: document.getElementById("suggestions"),
    form: document.getElementById("add-form"),
    input: document.getElementById("ticker-input"),
    themeToggle: document.getElementById("theme-toggle"),
    refreshBtn: document.getElementById("refresh-btn"),
    settingsBtn: document.getElementById("settings-btn"),
    settingsPanel: document.getElementById("settings-panel"),
    apikeyForm: document.getElementById("apikey-form"),
    apikeyUser: document.getElementById("apikey-user"),
    apikeyInput: document.getElementById("apikey-input"),
    apikeyClear: document.getElementById("apikey-clear"),
    modeBadge: document.getElementById("mode-badge"),
    footerNote: document.getElementById("footer-note"),
  };

  let tickers = loadTickers();
  const ranges = {};        // per-symbol chart range (days)
  const sectionData = {};   // per-symbol latest quote (for range redraws)

  /* ---------- persistence ---------- */
  function loadTickers() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return [...DEFAULT_TICKERS];
  }
  function saveTickers() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tickers));
  }

  /* ---------- formatting ---------- */
  const dash = (v, fn) => (v == null || Number.isNaN(v) ? "—" : fn(v));
  const fmtPrice = (n) =>
    "$" + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtSigned = (n) => (n >= 0 ? "+" : "") + n.toFixed(2);
  const fmtPct = (n) => (n >= 0 ? "+" : "") + n.toFixed(2) + "%";
  function fmtBig(n) {
    if (n >= 1e12) return "$" + (n / 1e12).toFixed(2) + "T";
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
    return "$" + n.toFixed(0);
  }
  function fmtVol(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(n);
  }

  /* ---------- chart SVG ---------- */
  function buildPath(values, w, h, pad) {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const stepX = (w - pad * 2) / (values.length - 1);
    return values
      .map((v, i) => {
        const x = pad + i * stepX;
        const y = pad + (h - pad * 2) * (1 - (v - min) / range);
        return (i === 0 ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1);
      })
      .join(" ");
  }

  function chart(values, up, w = 880, h = 220) {
    const pad = 6;
    const color = up ? "var(--up)" : "var(--down)";
    const line = buildPath(values, w, h, pad);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const stepX = (w - pad * 2) / (values.length - 1);
    const lastX = pad + (values.length - 1) * stepX;
    const lastY = pad + (h - pad * 2) * (1 - (values[values.length - 1] - min) / range);
    const gid = "g" + Math.random().toString(36).slice(2, 8);
    const area = line + ` L ${lastX.toFixed(1)} ${h} L ${pad} ${h} Z`;
    const lines = [0.25, 0.5, 0.75]
      .map((f) => {
        const y = (pad + (h - pad * 2) * f).toFixed(1);
        return `<line x1="${pad}" x2="${w - pad}" y1="${y}" y2="${y}" stroke="var(--border)" stroke-width="1" stroke-dasharray="3 4" opacity="0.5"/>`;
      })
      .join("");
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient></defs>
      ${lines}
      <path d="${area}" fill="url(#${gid})"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2"
            stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="3.5" fill="${color}"/>
    </svg>`;
  }

  const RANGES = [
    { label: "1W", days: 7 },
    { label: "1M", days: 30 },
    { label: "3M", days: 90 },
    { label: "6M", days: 999 },
  ];

  /* ---------- rendering ---------- */
  function render() {
    els.stack.innerHTML = "";
    updateModeChrome();
    if (tickers.length === 0) {
      els.empty.hidden = false;
      renderSuggestions();
      return;
    }
    els.empty.hidden = true;
    tickers.forEach((sym) => {
      const el = buildShell(sym);
      els.stack.appendChild(el);
      fillSection(el, sym); // async; not awaited so sections load independently
    });
  }

  function buildShell(symbol) {
    const section = document.createElement("section");
    section.className = "stock loading";
    section.dataset.symbol = symbol;
    section.innerHTML = `
      <div class="stock-head">
        <div class="stock-id">
          <h2 class="stock-sym">${symbol}</h2>
          <span class="stock-name">Loading…</span>
        </div>
        <button class="stock-remove btn btn-icon" title="Remove ${symbol}" aria-label="Remove ${symbol}">✕</button>
      </div>
      <div class="chart-host"><div class="loading-row">Fetching data…</div></div>`;
    section.querySelector(".stock-remove").addEventListener("click", () => removeTicker(symbol));
    return section;
  }

  async function fillSection(el, symbol) {
    let q;
    try {
      q = await DataSource.getQuote(symbol);
    } catch (e) {
      el.querySelector(".chart-host").innerHTML =
        `<div class="loading-row error">Could not load ${symbol}.</div>`;
      return;
    }
    if (!el.isConnected) return; // removed while loading
    sectionData[symbol] = q;
    el.classList.remove("loading");
    el.innerHTML = sectionHTML(symbol, q);
    wireSection(el, symbol);
  }

  function sectionHTML(symbol, q) {
    const up = q.changePct >= 0;
    if (!(symbol in ranges)) ranges[symbol] = 90;

    const rows = [
      ["Open", dash(q.open, fmtPrice)],
      ["Day range", q.dayLow != null && q.dayHigh != null ? `${fmtPrice(q.dayLow)} – ${fmtPrice(q.dayHigh)}` : "—"],
      ["52-wk range", q.week52Low != null && q.week52High != null ? `${fmtPrice(q.week52Low)} – ${fmtPrice(q.week52High)}` : "—"],
      ["Volume", dash(q.volume, fmtVol)],
      ["Market cap", dash(q.marketCap, fmtBig)],
      ["P/E ratio", dash(q.peRatio, (v) => v.toFixed(2))],
      ["Div. yield", q.divYield != null && q.divYield > 0 ? q.divYield.toFixed(2) + "%" : "—"],
      ["Sector", q.sector || "—"],
    ];
    const tableRows = rows.map((r) => `<tr><th>${r[0]}</th><td>${r[1]}</td></tr>`).join("");

    const newsItems = (q.news || [])
      .map(
        (n) => `<li class="news-item">
          <span class="news-dot ${n.sentiment}"></span>
          <div>
            <div class="news-headline">${escapeHtml(n.headline)}</div>
            <div class="news-meta">${escapeHtml(n.source || "")}${n.time ? " · " + n.time : ""}</div>
          </div>
        </li>`
      )
      .join("") || `<li class="news-meta">No recent news.</li>`;

    const badge = q.live
      ? `<span class="src-badge live" title="${q.note || "Live data"}">LIVE</span>`
      : `<span class="src-badge demo" title="${q.note || "Demo data"}">DEMO</span>`;

    return `
      <div class="stock-head">
        <div class="stock-id">
          <h2 class="stock-sym">${q.symbol} ${badge}</h2>
          <span class="stock-name">${escapeHtml(q.name)}${q.sector && q.sector !== "—" ? " · " + escapeHtml(q.sector) : ""}</span>
        </div>
        <div class="stock-quote">
          <span class="stock-price">${dash(q.price, fmtPrice)}</span>
          <span class="chip ${up ? "up" : "down"}">${up ? "▲" : "▼"} ${fmtSigned(q.change)} (${fmtPct(q.changePct)})</span>
        </div>
        <button class="stock-remove btn btn-icon" title="Remove ${q.symbol}" aria-label="Remove ${q.symbol}">✕</button>
      </div>

      <div class="range-tabs">
        ${RANGES.map((r) => `<button class="range-tab ${r.days === ranges[symbol] ? "active" : ""}" data-days="${r.days}">${r.label}</button>`).join("")}
      </div>
      <div class="chart-host"></div>

      <div class="stock-body">
        <div class="panel">
          <h3 class="panel-title">Key data</h3>
          <table class="data-table"><tbody>${tableRows}</tbody></table>
        </div>
        <div class="panel">
          <h3 class="panel-title">Top news</h3>
          <ul class="news-list">${newsItems}</ul>
        </div>
      </div>`;
  }

  function wireSection(el, symbol) {
    const q = sectionData[symbol];
    const host = el.querySelector(".chart-host");
    drawChart(host, q, ranges[symbol]);
    el.querySelectorAll(".range-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        ranges[symbol] = Number(tab.dataset.days);
        el.querySelectorAll(".range-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        drawChart(host, q, ranges[symbol]);
      });
    });
    el.querySelector(".stock-remove").addEventListener("click", () => removeTicker(symbol));
  }

  function drawChart(host, q, days) {
    const sliced = MockData.sliceSeries(q.series, days);
    const closes = sliced.map((d) => d.close);
    if (closes.length < 2) {
      host.innerHTML = `<div class="loading-row">Not enough data to chart.</div>`;
      return;
    }
    const rangeUp = closes[closes.length - 1] >= closes[0];
    const pct = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;
    host.innerHTML =
      chart(closes, rangeUp) +
      `<div class="chart-foot">Period change:
        <span class="${rangeUp ? "up" : "down"}">${fmtPct(pct)}</span></div>`;
  }

  function renderSuggestions() {
    els.suggestions.innerHTML = "";
    MockData.suggestions().forEach((sym) => {
      const b = document.createElement("button");
      b.className = "suggestion";
      b.textContent = "+ " + sym;
      b.addEventListener("click", () => addTicker(sym));
      els.suggestions.appendChild(b);
    });
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }

  /* ---------- mode chrome ---------- */
  function updateModeChrome() {
    const live = DataSource.isLive();
    els.modeBadge.textContent = live ? "LIVE DATA" : "DEMO DATA";
    els.modeBadge.className = "badge " + (live ? "badge-live" : "");
    els.footerNote.textContent = live
      ? "Live data via Alpha Vantage (cached; free-tier limits apply)."
      : "Prices are randomly simulated — not real market data.";
  }

  /* ---------- mutations ---------- */
  function addTicker(raw) {
    const sym = String(raw || "").trim().toUpperCase().replace(/[^A-Z.]/g, "");
    if (!sym) return;
    if (tickers.includes(sym)) {
      flashInput("Already tracking " + sym);
      els.stack.querySelector(`[data-symbol="${sym}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    tickers.push(sym);
    saveTickers();
    const el = buildShell(sym);
    els.empty.hidden = true;
    els.stack.appendChild(el);
    fillSection(el, sym);
    els.input.value = "";
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function removeTicker(sym) {
    tickers = tickers.filter((t) => t !== sym);
    delete ranges[sym];
    delete sectionData[sym];
    saveTickers();
    render();
  }
  function flashInput(msg) {
    const original = els.input.placeholder;
    els.input.value = "";
    els.input.placeholder = msg;
    setTimeout(() => (els.input.placeholder = original), 1600);
  }

  /* ---------- theme ---------- */
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) document.documentElement.setAttribute("data-theme", saved);
  }
  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
  }

  /* ---------- events ---------- */
  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    addTicker(els.input.value);
  });
  els.themeToggle.addEventListener("click", toggleTheme);

  els.refreshBtn.addEventListener("click", () => {
    DataSource.clearCache();
    render();
  });

  els.settingsBtn.addEventListener("click", () => {
    const willShow = els.settingsPanel.hidden;
    els.settingsPanel.hidden = !willShow;
    if (willShow) {
      els.apikeyUser.value = localStorage.getItem(LABEL_KEY) || DEFAULT_LABEL;
      els.apikeyInput.value = DataSource.getApiKey();
      // Focus the key field so Safari surfaces the Apple Passwords autofill suggestion.
      els.apikeyInput.focus();
    }
  });

  els.apikeyForm.addEventListener("submit", (e) => {
    e.preventDefault();
    localStorage.setItem(LABEL_KEY, (els.apikeyUser.value || DEFAULT_LABEL).trim());
    DataSource.setApiKey(els.apikeyInput.value);
    DataSource.clearCache();
    els.settingsPanel.hidden = true;
    render();
  });
  els.apikeyClear.addEventListener("click", () => {
    DataSource.setApiKey("");
    DataSource.clearCache();
    els.apikeyInput.value = "";
    els.settingsPanel.hidden = true;
    render();
  });

  /* ---------- boot ---------- */
  initTheme();
  render();
})();
