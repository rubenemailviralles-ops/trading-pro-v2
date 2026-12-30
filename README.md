# Trading Pro

Write a trading strategy in plain words, watch it trade through history bar by bar, find out where its results come from, try to break it, then run the same rules live.

**Open the app: https://rubenemailviralles-ops.github.io/trading-pro-v2/**

**Android app: [download Trading-Pro.apk](https://github.com/rubenemailviralles-ops/trading-pro-v2/releases/latest/download/Trading-Pro.apk)**. It keeps trading with the phone locked.

It works straight away in the browser, and there are four ways to trade with it:

| | Trades while the app is closed? | Needs |
|---|---|---|
| **The Android app** (Bybit, OANDA, Binance, Alpaca, cTrader) | Yes, while the phone is on and has internet | An Android phone and a broker account |
| **In the browser** (OANDA, cTrader) | No, only while it is open on your screen | A broker account |
| **The cTrader robot** | Yes, in cTrader's own free cloud | A cTrader account |
| **Your own server** (every broker) | Yes | A small Linux server |

> **Before you trade real money.** The Bybit, OANDA, Alpaca, Binance and cTrader connections follow each broker's published API and are tested against simulated servers, not real accounts. Run each one on a practice account first and compare every order with the broker's own screen. Nothing here is financial advice.

## The quick way

1. **Type your idea** in normal words: "Trade BTC on the 15m chart. Buy when the 9 EMA crosses above the 21 EMA, sell when it crosses below. Stop 1.5 ATR, target 3R, risk 1%."
2. **See how it was understood**: the rules in plain words and a real example on a chart you can scroll, zoom and open full screen. Anything it couldn't read is listed, never skipped in silence.
3. **Test it** on 50, 100, 200, 500, 1,000 or any number of trades up to 50,000. It goes back through real prices until it has enough, then uses other markets from the same source if you allow it. If history runs out you get fewer trades, never invented ones. Every result is saved with its strategy under **Systems**.
4. **Run it live** on paper or on a connected broker.

**All tools** opens the full version: the rule editor, replay, analysis, stress tests, drawing and strategy search.

### What "risk 1%" means

If the stop is hit, 1% of the account is gone with everything in it: the price distance, commission in, commission out and the slippage expected on the stop. The quantity is `account x 1% / (distance + fees + slippage)`, converted to the account's currency. Bybit and Binance real accounts use the commission rate the exchange reports for your account; elsewhere it uses the costs set for the market. Each trade in a test, and each live trade, shows the whole sum.

- Brokers trade in steps, and the quantity is always rounded down, so the real loss is 1% or slightly less.
- Price can jump past a stop. Then the loss is larger, and no position size can prevent that.
- Results are in R, where -1R is that full 1%. A "target 3R" sits three stop distances away and pays a little under +3R after costs.
- The cTrader robot and the MetaTrader 5 export size from the stop distance only, so there commission comes on top.

## Trade from your phone, without a server

**The Android app.** Download the APK above and open it; Android asks once to allow installs from your browser. Under **Connections**, allow it to run without battery limits, allow notifications, choose a PIN and connect your broker. A strategy you start then keeps running with the screen off or the app closed, behind a permanent notification that shows the open trade. If Android closes the app or the phone restarts, it starts again by itself and picks the trade up.

- It needs the phone on and online. Without internet nothing new happens, but every open trade's stop rests at the broker. A server is still more dependable than a phone.
- Keeping the phone awake uses battery. Leave it on a charger when you can.
- Some makers close apps on their own whatever the settings say. The app links to what to switch off on yours.
- So that it can carry on after a restart, the phone keeps the key that opens your broker keys in Android's own key store until you tap **Lock now**. Anyone who can unlock the phone can open the app, so use a screen lock.
- It updates itself when you open it. Changes to the site arrive straight away, and running strategies carry on within seconds. If you are typing something, it shows an **Update now** button instead. When the shell changes, the app offers the new APK and installs it over the old one, which keeps strategies and keys.
- Releases need the repository secret `ANDROID_SIGNING_KEY`. Its public half is `apps/android/signing-certificate.pem`. Never replace either: phones only accept updates signed with the same key. Build 10 and earlier were signed with throwaway keys, so moving on from one of those takes one uninstall and reinstall.

Its source is in `apps/android`. A test on an Android emulator connects a pretend Bybit, locks the phone, forces deep sleep for ten minutes, kills the app and restarts the phone, and checks that trading goes on each time. It has not been run on every make of phone.

iPhones don't let any app do this. Use the cTrader robot or a server there.

**In the browser.** Open **Connections**, choose a PIN and connect OANDA or cTrader. Your broker keys are encrypted on that device with a key made from the PIN, and are only readable while the app is unlocked. A strategy then trades for as long as the app is on the screen; it keeps the screen awake. Phones pause apps that are locked or in the background, so nothing new happens then. The stop of every open trade rests at the broker, and the app picks the trade up again when you come back and enter the PIN. Real money stays off until you switch it on there. Anyone who gets both the phone and the PIN can trade, so use a long PIN and keep the phone locked.

For cTrader you need an application of your own from [openapi.ctrader.com](https://openapi.ctrader.com) and a refresh token from its Playground, because cTrader doesn't let a website without a server finish its normal sign-in.

**With the app closed.** On the Build page choose **Export**, then **cTrader**. Download the robot, open it with the cTrader app, paste the strategy line into its settings and start it in the cloud. It has the prop firm guard, the news dates and the same rules as the app. It keeps nothing on disk, so after a restart it reads everything back from the open trade. Two differences: its guard measures total loss from the starting size only, and it stops guarding when you stop the robot. cTrader ends demo robots after seven days.

Its trades appear under **Live**, **Open at your broker**, if that account is also connected in the app. Don't run one strategy in both places on the same account.

Its source is in `apps/ctrader-bot`. The tests run its trading code against the backtest, restarting it every few bars. It has not yet been run inside cTrader itself, so start on a demo account.

## Run it around the clock on your own server

A small server that is always on works with every broker and keeps the keys off your phone. Any Linux server with 1 GB of memory and a public IP address works (Ubuntu or Debian is easiest). Open ports 80 and 443, then run this on it:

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
| **Build** | Turns a description into readable rules, and updates results as you edit. Versions, and export to TradingView and MetaTrader 5. |
| **Chart** | Over 100 indicators by name, Michael's Bands included, and over 80 drawing tools. **Use in my system** turns any line, zone or indicator into an entry, a filter, a stop or a target. |
| **Replay** | Plays the backtest on the chart from 0.5 bars a second to as fast as the screen draws. Shows entries, stops as they moved, targets, peak profit and R for every trade. |
| **Analyze** | Metrics, sessions, calendar, hour and weekday, distribution, months. Every filter updates everything. |
| **Stress test** | Settings sweep with walk-forward, other markets, Monte Carlo, prop firm challenge rules. |
| **Deploy** | Paper, practice account or real money, from the rules or from TradingView alerts. |

On a phone or tablet, open the app and choose "Add to Home Screen" to install it.

### Teach it by drawing

In **Build**, choose **Draw trades**. Pick Long or Short, tap a bar, then drag the dots to set entry, stop and target. Mark 10 or more trades you would have taken, including losers, and choose **Learn the rules**. The app checks which known setups, trends and sessions those spots share, compared with how often each occurs anyway, then writes the rules for you to test. If the drawings share nothing it says so. It recognises a fixed library of setups, so an unusual idea is better described in words.

**Add photos** takes up to 8 chart pictures per strategy. They stay in that browser. Reading them needs a server with `ANTHROPIC_API_KEY`: **Write the rules** then sends the photos and your description to Claude. Without a key they are kept for reference only.

### Find a strategy, without fooling yourself

In **Build**, choose **Find for me**. It tries 400 to 3,000 combinations of entries, trend filters, stops and exits on the market you picked, and keeps only those that pass four checks:

1. At least 40 trades on the first 70% of history. Only that part guides the search.
2. Better than the best that luck reaches when that many useless ideas are tried. The bar rises each time you search the same market.
3. Still profitable on the last 30%, which the search never saw.
4. Still profitable when its numbers are nudged by a fifth.

Most searches find nothing. It refuses to run on simulated prices.

### Several markets

**Stress test > Several markets** tests the rules on each market, then all of them on one account with a cap on how many trades may be open together. **Use this group** offers the same group under Deploy, where the cap, the daily loss limit and (on paper) the balance are shared.

The **Scanner** checks every listed market for common setups, or for one of your own strategies, on finished bars only.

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

Trade management and news:

| Line | What it does |
|---|---|
| `take 50% at 1R` | Banks part of the trade there. Up to four lines. |
| `add 50% at 1R`, `add 50% at -0.5R` | Adds to a winner, or on a dip. The first entry is made smaller, so with every add filled and the stop hit the trade still loses about 1R. |
| `avoid news 30 minutes` | No entries that close to major news for that market (below). |
| `close before news` | Also closes open trades before them. |

Percentages are shares of the first entry. Every market avoids Fed rate decisions, the US jobs report and US inflation. Markets in euro, pound or yen also avoid the rate decisions of the European Central Bank, the Bank of England or the Bank of Japan. The Bank of Japan publishes no exact time, so the whole window from 11:00 to 14:00 in Tokyo counts. The dates are the published ones from each bank and statistics office, from 2015 to the end of 2027, and sit in `packages/core/src/news.ts`. Surprise announcements are not in it, and neither are jobs or inflation figures outside the US.

The **News** page shows what is coming up, with crypto headlines from CoinDesk, Cointelegraph, Decrypt, The Block and Bitcoin Magazine. A server reads the publishers' own feeds. Without one, the app asks cryptocurrency.cv, a free public service that gathers them, because publishers don't allow direct reading from a browser. Strategies never trade on headlines.

### Prop firm guard

Switch it on under **Deploy**. Enter the account size, the daily and total loss limits and the time zone of the firm's midnight. It watches the whole account, open trades included, and at 80% of either limit (you choose the share) it closes every trade the app opened and stops. A daily stop lifts at the firm's midnight. A total stop stays until you reset it. It also refuses a trade that could take the account past that level if it and every open trade lost. The meters are on the **Live** page.

A sudden gap can still go past a limit, and it can't close trades you opened elsewhere. Firms change their rules and some forbid automated trading or shared servers, so confirm yours in writing.

### Run it in MetaTrader 5

**Export** on the Build page writes an Expert Advisor: put the file in `MQL5/Experts`, compile it in MetaEditor and try it in the Strategy Tester. It carries its own copies of the app's indicators, sessions and news dates, and sizes each trade from the stop. Set **BrokerClock** to match your broker; if it is wrong the EA says so and takes no trades. It has to run on a computer or server where MetaTrader stays open.

The tests compile each export as C++ against a small simulated MetaTrader and check that it takes the same trades as the backtest. It has not been compiled in MetaEditor itself, so report anything it complains about.

It is a small language rather than JavaScript or Python so that a strategy can never run arbitrary code on the machine that holds your broker keys. The full reference is on the Build page.

### How trades are filled

These choices make results less flattering and closer to reality.

- A signal on a closed bar fills at the next bar's open.
- If one bar touches both stop and target, the stop is assumed to have come first. The trade is marked.
- If one bar touches the stop and a `take` level, the profit is not counted. If it touches the stop and an `add` level, the add is assumed to have filled first.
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
| Bitstamp | Bitcoin since 2011, other coins and the euro since 2016 or 2017. Testing and paper only | Nothing |
| Binance futures | Crypto perpetuals, Bitcoin since 2019 | Nothing |
| OANDA | Forex, gold, indices | A connection. Practice accounts are free. |
| cTrader | Whatever your broker offers there | A connection. Demo accounts are free. |
| Alpaca | US stocks and ETFs | A connection. Paper accounts are free. |
| CSV | Anything | A file from TradingView (chart menu, Export chart data) or MetaTrader |

Only real prices are used outside the simulated markets. A source that has nothing before a date gives a shorter test, and the app says so. Bitstamp repeats the last price when nobody traded; those bars are dropped, never traded on. The first download of ten years takes a few minutes and is then kept.

TradingView has no public market data API. Its data comes in through CSV exports, its signals through alerts.

## Connecting a broker

Open **Connections**. Each key is checked with the broker before it is stored.

- **OANDA**: Manage API Access, generate a token. You also need the account ID, such as `101-004-1234567-001`.
- **Bybit**: switch to Demo Trading (or your real account), open API and create a system-generated key with read and write access to contract orders and positions, withdrawals off. The two accounts have separate keys. It trades USDT perpetuals on a Unified Trading Account in one-way mode, using the leverage set at Bybit. Keys with no fixed IP address expire; the app says when. Keys that can withdraw are refused.
- **Alpaca**: switch the dashboard to paper or live, then generate a key pair.
- **Binance futures**: create a key with futures trading on and withdrawals off, limited to your IP address. The account must be in one-way mode. For practice, use the futures demo site.

- **cTrader**: sign in at [openapi.ctrader.com](https://openapi.ctrader.com) and add an application. Copy the address the app shows under **Connect cTrader** into its redirect list, but not as the first entry. Once cTrader has approved it, enter its client ID and secret, sign in on cTrader's own page and pick your accounts. The sign-in renews itself about every 25 days while the server runs. Enter these on your own server only, never in a chat or in this repository.

cTrader entries leave with a stop attached at the planned distance, which is set to the exact price as soon as the order fills. If that is refused, the trade is closed.

With Bybit, OANDA and Alpaca, the stop goes in together with the entry. On Binance it follows immediately after, and if it is refused the entry is closed. Either way the stop rests at the broker, so it holds even if this machine is off. Moving a trailing stop needs the engine running.

Use one account per symbol. The app refuses to trade a symbol the account already holds.

### Real money

1. Run the strategy on a practice account first.
2. Set `ALLOW_LIVE_TRADING=true` and restart.
3. Add a connection with **Real money** selected.
4. On Deploy, type the strategy's name to confirm.

Every deployment has a daily loss limit, and the prop firm guard can watch the whole account. **Close and stop everything** on the Live page closes all trades at market price.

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
  lang/            Rule language: parser, compiler, Pine and MQL5 export
  indicators/      Indicators over typed arrays
  engine/          Position logic and backtester
  analytics/       Metrics, sessions, calendar, findings
  robust/          Sweeps, walk-forward, prop challenge
  translate/       Built-in phrase reader
apps/engine        Always-on service. The only process that sees keys.
  vault/ data/ brokers/ live/ notify/
apps/android       Android app that runs the web app with the phone locked.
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

- With a broker, `take` and `add` are sent as market orders when the server sees price reach the level, so they can fill slightly worse than the backtest. The stop always rests at the broker for the full size.
- `take` and `add` do not run on Alpaca accounts, because Alpaca locks the shares under the resting stop.
- History: up to a year of 1-minute bars, five years of 5-minute bars, and everything the source has from 15 minutes up. No tick data. CSV files have no limit.
- `vwap`, `prev_day_*` and the daily limits reset at 00:00 UTC.
- MetaTrader brokers can't be connected directly, because MetaTrader has no web API.
- Paper trades use polled prices, so fast moves between polls are filled from the bar's high and low.

## Strategies told in steps

Descriptions can use liquidity sweeps, breaks of structure (BOS, CHoCH, MSS), fair value gaps, inverse gaps, order blocks and equilibrium, on several timeframes: "4h liquidity sweep, then on 5m wait for a fair value gap and enter". The app says back how it read each step and which definitions it filled in. In the rules, `followed(a, b, 60)` means b within 60 bars after a, and `first_since(a, b)` gives one trade per setup.

## Drawings in the rules

A drawing is written into the rules as plain numbers, such as `trendline1 = line("2026-12-01 10:00", 60000, "2026-12-20 10:00", 62000)`, so it works the same in the backtest, in live trading and in the exports. It counts from its last point on, because before that nobody could have drawn it. It belongs to one market, so tests on other markets leave it out.

## Where indicators come from

`packages/core/src/indicators` holds the basic functions and `packages/core/src/lang/macros.ts` writes the rest in the rule language itself. `packages/core/test/reference.json` holds values from TA-Lib, pandas-ta and SciPy that the tests compare with. Every function is also compared between the app, the MetaTrader export and the cTrader robot. The TradingView export is checked for form only, not run in TradingView. Left out: indicators that need data candles don't have (on-chain, fundamentals, market breadth, volume delta from smaller bars), Technical Ratings, Seasonality, Moon Phases and Rob Booker's scripts.
