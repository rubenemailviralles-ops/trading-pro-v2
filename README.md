# Trading Pro

Write a trading strategy in plain words, watch it trade through history bar by bar, find out where its results come from, try to break it, then run the same rules live.

**Open the app: https://rubenemailviralles-ops.github.io/trading-pro-v2/**

It works straight away in the browser. To trade around the clock, link it to your own server, which holds your encrypted broker keys and keeps trading when the app is closed.

> **Before you trade real money.** The OANDA, Alpaca and Binance connections follow each broker's published API and are tested against simulated servers, not real accounts. Run each one on a practice account first and compare every order with the broker's own screen. Nothing here is financial advice.

## Run it around the clock

GitHub Pages only serves the app itself. It can't run programs or keep secrets, so trading needs a small server that is always on. Any Linux server with 1 GB of memory and a public IP address works (Ubuntu or Debian is easiest). Open ports 80 and 443, then run this on it:

```bash
curl -fsSL https://raw.githubusercontent.com/rubenemailviralles-ops/trading-pro-v2/main/deploy/install.sh | sudo bash
```

It installs Docker, starts Trading Pro with an https certificate, and prints an **address** and a **password**. In the app, open **Connections**, enter both, and add your broker there. From then on:

- The server checks every bar and places trades with every app closed.
- It starts again by itself after a crash or reboot and picks up open trades.
- Broker keys stay on the server, encrypted, and are never sent back to the app.
- The app stays signed in for a week. Trading doesn't depend on being signed in.

Useful commands, run in `/opt/trading-pro/deploy` on the server:

| | |
|---|---|
| Update | run the install command again, ideally with no trade open |
| See the log | `docker compose logs -f app` |
| Allow real money | set `ALLOW_LIVE_TRADING=true` in `.env`, then `docker compose up -d` |
| Use your own domain | set `DOMAIN` in `.env`, then `docker compose up -d` |
| Back up | copy `.env` and the `trading-pro_data` Docker volume somewhere safe |

If you fork this repository, set `APP_ORIGINS` in `.env` to your own Pages address, such as `https://you.github.io`.

Pick a server region your broker allows. Binance refuses connections from some countries, including the United States.

## Start on your own computer

You need Node.js 22.13 or newer.

```bash
npm install
npm run dev          # http://localhost:3000
```

No accounts or settings are required. Simulated markets work straight away.

For daily use, the production build is much faster:

```bash
npm run build
npm start
```

`npm start` restarts the engine by itself if it ever crashes. Open trades are picked up again from the database.

## How it works

| Stage | What it does |
|---|---|
| **Build** | Turns a description into readable rules, and updates results as you edit. Versions and Pine Script export. |
| **Replay** | Plays the backtest on the chart from 0.5 bars a second to as fast as the screen draws. Shows entries, stops as they moved, targets, peak profit and R for every trade. |
| **Analyze** | Metrics, sessions, calendar, hour and weekday, distribution, months. Every filter updates everything. |
| **Stress test** | Settings sweep with walk-forward, other markets, Monte Carlo, prop firm challenge rules. |
| **Deploy** | Paper, practice account or real money, from the rules or from TradingView alerts. |

On a phone or tablet, open the app and choose "Add to Home Screen" to install it.

### Teach it by drawing

In **Build**, choose **Draw trades**. Pick Long or Short, tap a bar, then drag the dots to set entry, stop and target. Mark 10 or more trades you would have taken, including losers, and choose **Learn the rules**. The app checks which known setups, trends and sessions those spots share, compared with how often each occurs anyway, then writes the rules for you to test. If the drawings share nothing it says so. It recognises a fixed library of setups, so an unusual idea is better described in words.

**Add photos** takes up to 8 chart pictures per strategy. They stay in that browser. Reading them needs a server with `ANTHROPIC_API_KEY`: **Write the rules** then sends the photos and your description to Claude. Without a key they are kept for reference only.

### The rules

```
strategy "Trend pullback"

trend = ema(close, 50) on 1h
rsi14 = rsi(close, 14)

long when close > trend and rsi14 crosses above 40
short when close < trend and rsi14 crosses below 60

stop 1.5 * atr(14)
target 2.5R
breakeven at 1R

session london, newyork
max 3 trades per day
risk 1%
```

It is a small language rather than JavaScript or Python so that a strategy can never run arbitrary code on the machine that holds your broker keys. The full reference is on the Build page.

### How trades are filled

These choices make results less flattering and closer to reality.

- A signal on a closed bar fills at the next bar's open.
- If one bar touches both stop and target, the stop is assumed to have come first. The trade is marked.
- A gap through the stop fills at the open, so a loss can exceed 1R.
- Trailing and break-even moves apply from the next bar.
- Higher timeframe values appear only once that bar has closed.
- Commission and slippage are charged on every trade. Set them under **Costs**.
- One trade at a time per strategy. Signals during a trade are ignored.

The live runner calls the same functions as the backtester, and a test checks that both produce the same trades.

## Settings

Copy `.env.example` to `.env`. Everything is optional.

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Claude reads free-form descriptions. Without it, a built-in reader handles common phrases. |
| `AI_MODEL` | Which Claude model to use. |
| `ALLOW_LIVE_TRADING` | Must be `true` before any real-money order is possible. |
| `APP_PASSWORD` | Required to open the app from another device. |
| `WEB_HOST`, `WEB_PORT` | Where the app listens. |
| `APP_ORIGINS` | Other copies of the app that may sign in to this server. |
| `PUBLIC_WEBHOOK_URL` | Your public address for TradingView alerts. |
| `DATA_DIR` | Database, price cache and generated secrets. **Back this folder up.** |
| `MASTER_KEY`, `ENGINE_TOKEN` | Generated on first start. Set them to manage secrets yourself. |
| `ALPACA_FEED` | `iex` (free) or `sip` (paid). |

## Market data

| Source | Covers | Needs |
|---|---|---|
| Simulated | Four made-up markets, live as well | Nothing. Results mean nothing for real markets. |
| Binance futures | Crypto perpetuals | Nothing |
| OANDA | Forex, gold, indices | A connection. Practice accounts are free. |
| Alpaca | US stocks and ETFs | A connection. Paper accounts are free. |
| CSV | Anything | A file from TradingView (chart menu, Export chart data) or MetaTrader |

TradingView has no public market data API. Its data comes in through CSV exports, its signals through alerts.

## Connecting a broker

Open **Connections**. Each key is checked with the broker before it is stored.

- **OANDA**: Manage API Access, generate a token. You also need the account ID, such as `101-004-1234567-001`.
- **Alpaca**: switch the dashboard to paper or live, then generate a key pair.
- **Binance futures**: create a key with futures trading on and withdrawals off, limited to your IP address. The account must be in one-way mode. For practice, use the futures demo site.

With OANDA and Alpaca, the stop goes in together with the entry. On Binance it follows immediately after, and if it is refused the entry is closed. Either way the stop rests at the broker, so it holds even if this machine is off. Moving a trailing stop needs the engine running.

Use one account per symbol. The app refuses to trade a symbol the account already holds.

### Real money

1. Run the strategy on a practice account first.
2. Set `ALLOW_LIVE_TRADING=true` and restart.
3. Add a connection with **Real money** selected.
4. On Deploy, type the strategy's name to confirm.

Every deployment has a daily loss limit. **Close and stop everything** on the Live page closes all trades at market price.

## TradingView alerts

Choose **TradingView alerts** on the Deploy page to get a private address. On a server set up with the installer this already works. On your own computer, TradingView needs a way in, for example through a Cloudflare tunnel:

```bash
cloudflared tunnel --url http://127.0.0.1:4100
```

Set `PUBLIC_WEBHOOK_URL` to the address it prints and restart. The alert message is JSON:

```json
{"action": "buy", "stop": 2640.5, "target": 2670}
```

`action` is `buy`, `sell`, `close`, or `stop` to tighten the stop. Opening a trade requires a stop.

## Using it from your phone

The easiest way is the hosted app linked to your server, as above. To use a copy running on your computer instead, set `APP_PASSWORD` and `WEB_HOST=0.0.0.0`, then open `http://<computer's address>:3000` on the same network. Beyond your own network, put it behind HTTPS (a tunnel or a reverse proxy), never on an open port. Expose the web app's port only, not the engine's.

Live trading needs the engine running all the time, so use a machine that doesn't sleep.

## Code

```
packages/core      Pure TypeScript, no I/O. Runs in the browser and in Node.
  lang/            Rule language: parser, compiler, Pine export
  indicators/      Indicators over typed arrays
  engine/          Position logic and backtester
  analytics/       Metrics, sessions, calendar, findings
  robust/          Sweeps, walk-forward, prop challenge
  translate/       Built-in phrase reader
apps/engine        Always-on service. The only process that sees keys.
  vault/ data/ brokers/ live/ notify/
apps/web           Next.js. Backtests run in web workers.
e2e/               Browser tests against a fake exchange
```

To add a broker, implement `Broker` in `apps/engine/src/brokers/broker.ts`. To add an indicator, add one entry to `packages/core/src/lang/functions.ts`; the editor, docs, sweeps and lookahead test pick it up. Pine export passes unknown names through as `ta.<name>`, so add a case in `lang/pine.ts` when TradingView's name differs.

```bash
npm test             # unit tests
npm run check        # types, unit tests, build
npm run e2e          # browser tests; run `npm run build` and `npx playwright install chromium` first
```

## Known limits

- Whole positions only: no partial profit taking and no pyramiding.
- Two years of history at most, 90 days for 1-minute bars. CSV files have no limit.
- `vwap`, `prev_day_*` and the daily limits reset at 00:00 UTC.
- MetaTrader brokers can't be connected directly, because MetaTrader has no web API.
- Paper trades use polled prices, so fast moves between polls are filled from the bar's high and low.
