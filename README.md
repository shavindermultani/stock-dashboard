# Stock Watchlist Dashboard

A simple, static stock watchlist. Add tickers and get a dashboard card for each
— price, day change, a sparkline, and key stats — plus a detail view with a
larger chart and range selector. Your watchlist is saved in your browser.

> **Note:** prices are **simulated** (deterministic mock data) so the app works
> with zero setup and no API keys. Each ticker always shows the same series.
> See [Using real data](#using-real-data) to wire in a live feed.

## Run locally

It's a static site — no build step. Either:

```sh
# open the file directly
open index.html

# …or serve it (recommended; some browsers restrict file:// behavior)
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Deploy to GitHub Pages

1. Create a repo and push these files:
   ```sh
   git add -A && git commit -m "Stock watchlist dashboard"
   git branch -M main
   git remote add origin git@github.com:<you>/stock-dashboard.git
   git push -u origin main
   ```
2. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a
   branch**, branch `main` / root `/`.
3. Your site goes live at `https://<you>.github.io/stock-dashboard/`.

No backend is needed — everything runs in the browser.

## Files

| File           | Purpose                                                      |
| -------------- | ----------------------------------------------------------- |
| `index.html`   | Page structure                                              |
| `styles.css`   | Styling + light/dark theme                                  |
| `mock-data.js` | Deterministic price-series generator (swap for a real API)  |
| `app.js`       | Watchlist state, rendering, charts, detail panel            |

## Using real data

The UI only depends on the object returned by `MockData.getQuote(symbol)` in
`mock-data.js`. To go live:

1. Sign up for a free provider (e.g. [Finnhub](https://finnhub.io) or
   [Alpha Vantage](https://www.alphavantage.co)).
2. Replace `getQuote()` with a `fetch()` that returns the **same shape**
   (`price`, `change`, `changePct`, `series`, etc.).
3. Make it `async` and `await` it in `app.js` (`render` / `openDetail`).

Because every component reads from that one shape, the rest of the app stays
unchanged.

### API key storage

Enter your key via the ⚙ button. The settings form is structured like a login
form (label + password field with `autocomplete` hints), so on **Safari** your
browser offers to save it in **Apple Passwords** (synced via iCloud Keychain)
and autofills it on return visits. A copy is also kept in `localStorage` for
convenience, so it works without re-autofilling. The key is never committed or
uploaded anywhere except to Alpha Vantage when fetching quotes. Other browsers
(Chrome/Firefox) offer the same save/autofill via their own password managers.

## Features

- Add / remove tickers; watchlist persisted in `localStorage`
- Per-stock card: price, % change, sparkline, volume, day range, market cap
- Detail panel: large chart, 1W/1M/3M/6M ranges, 52-week range, P/E, sector
- Summary bar: count, advancers/decliners, average day change
- Light/dark theme toggle
- Keyboard friendly (Enter to open, Esc to close)
