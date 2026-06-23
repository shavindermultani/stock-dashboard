/*
 * data-source.js
 * Unified async data layer. Returns the SAME quote shape as MockData.getQuote
 * so the UI never changes. With an Alpha Vantage API key set it fetches live
 * data (cached per-endpoint in localStorage, requests spaced to respect the
 * free tier). With no key — or on a rate-limit/error — it transparently falls
 * back to the deterministic mock so the page always renders.
 *
 * Free tier reality: ~25 requests/day and ~5/min. We therefore:
 *   - cache aggressively (OVERVIEW 7d, daily series 12h, news 6h)
 *   - space live network calls ~13s apart (cache hits bypass the queue)
 *   - treat the daily time-series as the source of price/chart; OVERVIEW and
 *     NEWS are best-effort (missing pieces fall back to reference/mock data)
 */
(function (global) {
  "use strict";

  const KEY_STORE = "watchlist.apikey.v1";
  const CACHE_PREFIX = "av:";
  const BASE = "https://www.alphavantage.co/query";
  const MIN_INTERVAL_MS = 13000; // stay under ~5 calls/min

  const TTL = {
    OVERVIEW: 7 * 24 * 3600e3,
    TIME_SERIES_DAILY: 12 * 3600e3,
    NEWS_SENTIMENT: 6 * 3600e3,
  };

  /* ---------- API key ---------- */
  function getApiKey() {
    return (localStorage.getItem(KEY_STORE) || "").trim();
  }
  function setApiKey(k) {
    const v = (k || "").trim();
    if (v) localStorage.setItem(KEY_STORE, v);
    else localStorage.removeItem(KEY_STORE);
  }
  function isLive() {
    return getApiKey().length > 0;
  }

  /* ---------- cache ---------- */
  function cacheKey(fn, sym) {
    return CACHE_PREFIX + fn + ":" + sym;
  }
  function readCache(fn, sym) {
    try {
      const raw = localStorage.getItem(cacheKey(fn, sym));
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }
  function writeCache(fn, sym, data) {
    try {
      localStorage.setItem(cacheKey(fn, sym), JSON.stringify({ t: Date.now(), data }));
    } catch (_) {}
  }
  function clearCache() {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(CACHE_PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  }

  /* ---------- spaced fetch queue ---------- */
  let lastFetchAt = 0;
  const queue = [];
  let draining = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function drain() {
    if (draining) return;
    draining = true;
    while (queue.length) {
      const job = queue.shift();
      const wait = Math.max(0, MIN_INTERVAL_MS - (Date.now() - lastFetchAt));
      if (wait) await sleep(wait);
      lastFetchAt = Date.now();
      try {
        job.resolve(await rawFetch(job.url));
      } catch (e) {
        job.reject(e);
      }
    }
    draining = false;
  }
  function spacedFetch(url) {
    return new Promise((resolve, reject) => {
      queue.push({ url, resolve, reject });
      drain();
    });
  }

  function RateLimitError(msg) {
    const e = new Error(msg || "rate limited");
    e.rateLimited = true;
    return e;
  }

  async function rawFetch(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    // Alpha Vantage signals throttling via Note/Information, bad input via Error Message.
    if (json.Note || json.Information) throw RateLimitError(json.Note || json.Information);
    if (json["Error Message"]) throw new Error(json["Error Message"]);
    return json;
  }

  function buildUrl(fn, sym, extra) {
    const p = new URLSearchParams({ function: fn, apikey: getApiKey() });
    if (fn === "NEWS_SENTIMENT") p.set("tickers", sym);
    else p.set("symbol", sym);
    Object.entries(extra || {}).forEach(([k, v]) => p.set(k, v));
    return BASE + "?" + p.toString();
  }

  /**
   * Cached fetch. Returns { data, stale }. On throttle/error, serves stale
   * cache if present; otherwise rethrows.
   */
  async function fetchCached(fn, sym, extra) {
    const cached = readCache(fn, sym);
    if (cached && Date.now() - cached.t < TTL[fn]) return { data: cached.data, stale: false };
    try {
      const data = await spacedFetch(buildUrl(fn, sym, extra));
      writeCache(fn, sym, data);
      return { data, stale: false };
    } catch (e) {
      if (cached) return { data: cached.data, stale: true };
      throw e;
    }
  }

  /* ---------- mappers ---------- */
  const num = (v) => {
    const n = Number(v);
    return v == null || v === "" || v === "None" || v === "-" || Number.isNaN(n) ? null : n;
  };
  const round2 = (n) => Math.round(n * 100) / 100;

  function mapSeries(json) {
    const ts = json["Time Series (Daily)"];
    if (!ts) throw new Error("No daily series in response");
    return Object.keys(ts)
      .sort() // ascending by date string
      .map((date) => {
        const b = ts[date];
        return {
          date: new Date(date),
          open: num(b["1. open"]),
          high: num(b["2. high"]),
          low: num(b["3. low"]),
          close: num(b["4. close"]),
          volume: num(b["5. volume"]),
        };
      });
  }

  function parseAVTime(s) {
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(s || "");
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  }
  function relTime(d) {
    if (!d) return "";
    const sec = (Date.now() - d.getTime()) / 1000;
    if (sec < 3600) return Math.max(1, Math.round(sec / 60)) + "m ago";
    if (sec < 86400) return Math.round(sec / 3600) + "h ago";
    return Math.round(sec / 86400) + "d ago";
  }
  function sentimentClass(label) {
    if (/bull/i.test(label || "")) return "up";
    if (/bear/i.test(label || "")) return "down";
    return "neutral";
  }
  function mapNews(json, sym) {
    const feed = (json && json.feed) || [];
    return feed.slice(0, 4).map((item) => {
      const ts = (item.ticker_sentiment || []).find((t) => t.ticker === sym);
      const label = (ts && ts.ticker_sentiment_label) || item.overall_sentiment_label;
      return {
        headline: item.title,
        source: item.source,
        time: relTime(parseAVTime(item.time_published)),
        sentiment: sentimentClass(label),
      };
    });
  }

  /* ---------- public getQuote ---------- */
  async function getQuote(symbol) {
    const sym = symbol.toUpperCase();
    const mock = MockData.getQuote(sym); // reference/fallback (also gives name/sector)

    if (!isLive()) {
      return { ...mock, live: false, note: "Demo data — add an API key in ⚙ for live prices" };
    }

    // Required: daily series → price, change, chart, day range, volume.
    let seriesRes;
    try {
      seriesRes = await fetchCached("TIME_SERIES_DAILY", sym, { outputsize: "compact" });
    } catch (e) {
      const reason = e.rateLimited ? "rate limit reached" : "live data unavailable";
      return { ...mock, live: false, note: "Demo data — " + reason };
    }

    let series;
    try {
      series = mapSeries(seriesRes.data);
      if (!series.length) throw new Error("empty series");
    } catch (e) {
      return { ...mock, live: false, note: "Demo data — could not parse live series" };
    }

    const last = series[series.length - 1];
    const prev = series[series.length - 2] || last;
    const change = round2(last.close - prev.close);
    const changePct = prev.close ? round2((change / prev.close) * 100) : 0;

    // Best-effort fundamentals + news (never block the chart on these).
    let ov = null, news = null;
    try { ov = (await fetchCached("OVERVIEW", sym)).data; } catch (_) {}
    try { news = mapNews((await fetchCached("NEWS_SENTIMENT", sym, { limit: 10 })).data, sym); } catch (_) {}

    const ref = MockData.DIRECTORY[sym];
    const window52 = series.slice(-Math.min(series.length, 252));
    const divYield = ov ? num(ov.DividendYield) : null;

    return {
      symbol: sym,
      name: (ov && ov.Name) || (ref && ref[0]) || sym,
      sector: (ov && ov.Sector) || (ref && ref[1]) || "—",
      price: last.close,
      change,
      changePct,
      open: prev.close,
      dayHigh: last.high,
      dayLow: last.low,
      week52High: ov && num(ov["52WeekHigh"]) != null ? num(ov["52WeekHigh"]) : round2(Math.max(...window52.map((d) => d.high))),
      week52Low: ov && num(ov["52WeekLow"]) != null ? num(ov["52WeekLow"]) : round2(Math.min(...window52.map((d) => d.low))),
      volume: last.volume,
      marketCap: ov ? num(ov.MarketCapitalization) : null,
      peRatio: ov ? num(ov.PERatio) : null,
      divYield: divYield != null ? round2(divYield * 100) : null,
      news: news && news.length ? news : mock.news,
      series,
      live: true,
      note: seriesRes.stale ? "Live (cached)" : null,
    };
  }

  global.DataSource = { getQuote, getApiKey, setApiKey, isLive, clearCache };
})(window);
