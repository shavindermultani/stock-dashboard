/*
 * mock-data.js
 * Generates deterministic, realistic-looking price history per ticker.
 * Seeded by the ticker string so the same symbol always yields the same series
 * (stable across reloads). Swap generateSeries() for a real API later — see
 * the note at the bottom of this file.
 */
(function (global) {
  "use strict";

  // Small directory so known tickers get a real-ish name + sector.
  // Unknown tickers still work; they just show as "—".
  const DIRECTORY = {
    AAPL: ["Apple Inc.", "Technology", 195],
    MSFT: ["Microsoft Corp.", "Technology", 420],
    NVDA: ["NVIDIA Corp.", "Semiconductors", 125],
    GOOGL: ["Alphabet Inc.", "Communication Svcs", 175],
    AMZN: ["Amazon.com Inc.", "Consumer Disc.", 185],
    META: ["Meta Platforms", "Communication Svcs", 500],
    TSLA: ["Tesla Inc.", "Automotive", 245],
    AMD: ["Advanced Micro Devices", "Semiconductors", 165],
    NFLX: ["Netflix Inc.", "Communication Svcs", 650],
    JPM: ["JPMorgan Chase", "Financials", 200],
    V: ["Visa Inc.", "Financials", 280],
    DIS: ["Walt Disney Co.", "Communication Svcs", 100],
    KO: ["Coca-Cola Co.", "Consumer Staples", 62],
    BRK: ["Berkshire Hathaway", "Financials", 410],
    SPY: ["S&P 500 ETF", "Index Fund", 540],
    QQQ: ["Nasdaq 100 ETF", "Index Fund", 470],
    UBER: ["Uber Technologies", "Technology", 70],
    SHOP: ["Shopify Inc.", "Technology", 65],
    PLTR: ["Palantir Technologies", "Technology", 25],
    COIN: ["Coinbase Global", "Financials", 230],
  };

  // mulberry32 — fast seeded PRNG. Same seed => same sequence.
  function mulberry32(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // Box-Muller for normally-distributed daily returns.
  function gaussian(rand) {
    let u = 0, v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  const DAYS = 180; // ~6 months of trading history

  /**
   * Build a daily close series via geometric random walk with a mild drift,
   * plus per-day high/low/volume. Deterministic for a given symbol.
   */
  function generateSeries(symbol) {
    const sym = symbol.toUpperCase();
    const info = DIRECTORY[sym];
    const seed = hashString(sym);
    const rand = mulberry32(seed);

    const basePrice = info ? info[2] : 20 + rand() * 380;
    // Volatility & drift vary a bit per symbol but stay deterministic.
    const dailyVol = 0.012 + rand() * 0.022;       // 1.2%–3.4% daily sigma
    const drift = (rand() - 0.45) * 0.0009;          // slight up/down bias

    const series = [];
    let price = basePrice * (0.82 + rand() * 0.12); // start below "today"
    const today = new Date();

    for (let i = DAYS; i >= 0; i--) {
      const ret = drift + dailyVol * gaussian(rand);
      price = Math.max(1, price * (1 + ret));
      const intraday = price * dailyVol * (0.6 + rand());
      const high = price + Math.abs(gaussian(rand)) * intraday * 0.5;
      const low = price - Math.abs(gaussian(rand)) * intraday * 0.5;
      const volume = Math.round((4 + rand() * 26) * 1e6);

      const d = new Date(today);
      d.setDate(today.getDate() - i);
      series.push({
        date: d,
        close: round2(price),
        high: round2(Math.max(high, price)),
        low: round2(Math.max(1, Math.min(low, price))),
        volume,
      });
    }
    return series;
  }

  function round2(n) { return Math.round(n * 100) / 100; }

  /* ---- mock news ---- */
  const NEWS_SOURCES = ["Bloomberg", "Reuters", "CNBC", "MarketWatch", "WSJ", "Barron's", "Seeking Alpha"];
  const NEWS_TEMPLATES = [
    ["{name} tops quarterly earnings estimates", "up"],
    ["Analysts raise price target on {sym}", "up"],
    ["{name} unveils new product lineup", "up"],
    ["{sym} shares slip amid sector rotation", "down"],
    ["Insider buying reported at {name}", "up"],
    ["{name} expands into new international markets", "up"],
    ["{sym} faces regulatory scrutiny over pricing", "down"],
    ["{name} announces share buyback program", "up"],
    ["Supply-chain concerns weigh on {sym}", "down"],
    ["{name} partners on next-gen AI initiative", "up"],
    ["{sym} downgraded as growth outlook cools", "down"],
    ["{name} raises full-year guidance", "up"],
  ];
  const NEWS_TIMES = ["1h ago", "3h ago", "5h ago", "8h ago", "1d ago", "2d ago", "3d ago"];

  function generateNews(sym, name, rand) {
    const pool = NEWS_TEMPLATES.slice();
    const out = [];
    for (let i = 0; i < 4 && pool.length; i++) {
      const idx = Math.floor(rand() * pool.length);
      const [tpl, sentiment] = pool.splice(idx, 1)[0];
      out.push({
        headline: tpl.replace("{name}", name === "—" ? sym : name).replace("{sym}", sym),
        source: NEWS_SOURCES[Math.floor(rand() * NEWS_SOURCES.length)],
        time: NEWS_TIMES[i] || NEWS_TIMES[NEWS_TIMES.length - 1],
        sentiment,
      });
    }
    return out;
  }

  /**
   * Public: full quote object for a symbol, derived from the series.
   */
  function getQuote(symbol) {
    const sym = symbol.toUpperCase();
    const series = generateSeries(sym);
    const info = DIRECTORY[sym];
    const last = series[series.length - 1];
    const prev = series[series.length - 2];
    const change = round2(last.close - prev.close);
    const changePct = round2((change / prev.close) * 100);

    const year = series.slice(-Math.min(series.length, 252));
    const hi52 = Math.max(...year.map((d) => d.high));
    const lo52 = Math.min(...year.map((d) => d.low));

    // Fabricated-but-stable fundamentals.
    const rand = mulberry32(hashString(sym) ^ 0x9e3779b9);
    const sharesOut = (0.3 + rand() * 14) * 1e9;
    const marketCap = last.close * sharesOut;
    const peRatio = round2(8 + rand() * 45);
    const divYield = round2(rand() * 3.2);
    const news = generateNews(sym, info ? info[0] : "—", mulberry32(hashString(sym) ^ 0x1b873593));

    return {
      symbol: sym,
      name: info ? info[0] : "—",
      sector: info ? info[1] : "—",
      price: last.close,
      change,
      changePct,
      open: prev.close,
      dayHigh: last.high,
      dayLow: last.low,
      week52High: round2(hi52),
      week52Low: round2(lo52),
      volume: last.volume,
      marketCap,
      peRatio,
      divYield,
      news,
      series, // full history for charts
    };
  }

  /** Return the last N calendar days of closes (for ranged charts). */
  function sliceSeries(series, days) {
    return series.slice(Math.max(0, series.length - days));
  }

  function suggestions() {
    return ["AAPL", "NVDA", "MSFT", "TSLA", "GOOGL", "AMZN"];
  }

  global.MockData = { getQuote, sliceSeries, suggestions, DIRECTORY };

  /*
   * --- Wiring a REAL API later ---
   * Replace getQuote(symbol) with a fetch to your provider (Finnhub, Alpha
   * Vantage, etc.) returning the same shape. Because the rest of the app only
   * depends on this object's fields, the UI won't need to change. Make getQuote
   * async and `await` it in app.js's renderCard / openDetail.
   */
})(window);
