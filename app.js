/*
 * app.js — watchlist state, rendering, charts. Each symbol renders as a full
 * section (chart + data table + news) in a vertical stack. No click-to-reveal.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "watchlist.tickers.v1";
  const THEME_KEY = "watchlist.theme.v1";
  const DEFAULT_TICKERS = ["AAPL", "NVDA", "MSFT", "TSLA"];

  const els = {
    stack: document.getElementById("stack"),
    empty: document.getElementById("empty"),
    suggestions: document.getElementById("suggestions"),
    form: document.getElementById("add-form"),
    input: document.getElementById("ticker-input"),
    themeToggle: document.getElementById("theme-toggle"),
  };

  let tickers = loadTickers();
  // per-symbol chart range (days). Default ~3 months.
  const ranges = {};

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
    // light horizontal gridlines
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
    if (tickers.length === 0) {
      els.empty.hidden = false;
      renderSuggestions();
      return;
    }
    els.empty.hidden = true;
    tickers.forEach((t) => els.stack.appendChild(renderSection(t)));
  }

  function renderSection(symbol) {
    const q = MockData.getQuote(symbol);
    const up = q.changePct >= 0;
    if (!(symbol in ranges)) ranges[symbol] = 90;

    const section = document.createElement("section");
    section.className = "stock";
    section.dataset.symbol = symbol;

    const rows = [
      ["Open", fmtPrice(q.open)],
      ["Day range", `${fmtPrice(q.dayLow)} – ${fmtPrice(q.dayHigh)}`],
      ["52-wk range", `${fmtPrice(q.week52Low)} – ${fmtPrice(q.week52High)}`],
      ["Volume", fmtVol(q.volume)],
      ["Market cap", fmtBig(q.marketCap)],
      ["P/E ratio", String(q.peRatio)],
      ["Div. yield", q.divYield > 0 ? q.divYield.toFixed(2) + "%" : "—"],
      ["Sector", q.sector],
    ];
    const tableRows = rows
      .map((r) => `<tr><th>${r[0]}</th><td>${r[1]}</td></tr>`)
      .join("");

    const newsItems = q.news
      .map(
        (n) => `<li class="news-item">
          <span class="news-dot ${n.sentiment}"></span>
          <div>
            <div class="news-headline">${n.headline}</div>
            <div class="news-meta">${n.source} · ${n.time}</div>
          </div>
        </li>`
      )
      .join("");

    section.innerHTML = `
      <div class="stock-head">
        <div class="stock-id">
          <h2 class="stock-sym">${q.symbol}</h2>
          <span class="stock-name">${q.name}${q.sector !== "—" ? " · " + q.sector : ""}</span>
        </div>
        <div class="stock-quote">
          <span class="stock-price">${fmtPrice(q.price)}</span>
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

    // chart (re-rendered on range change)
    const host = section.querySelector(".chart-host");
    drawChart(host, q, ranges[symbol]);

    section.querySelectorAll(".range-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        ranges[symbol] = Number(tab.dataset.days);
        section.querySelectorAll(".range-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        drawChart(host, q, ranges[symbol]);
      });
    });
    section.querySelector(".stock-remove").addEventListener("click", () => removeTicker(symbol));

    return section;
  }

  function drawChart(host, q, days) {
    const sliced = MockData.sliceSeries(q.series, days);
    const closes = sliced.map((d) => d.close);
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
    render();
    els.input.value = "";
    els.stack.querySelector(`[data-symbol="${sym}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function removeTicker(sym) {
    tickers = tickers.filter((t) => t !== sym);
    delete ranges[sym];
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

  /* ---------- boot ---------- */
  initTheme();
  render();
})();
