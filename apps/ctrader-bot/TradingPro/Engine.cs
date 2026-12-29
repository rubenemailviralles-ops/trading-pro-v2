// The trading itself, free of anything from cTrader so that it can be tested on its own.
// Nothing is kept on disk, because cTrader's cloud keeps nothing: after a restart everything needed is read back
// from the open trade (its comment holds the first stop and size), the bars since, and the account's history.
using System;
using System.Collections.Generic;
using System.Globalization;

namespace TradingPro
{
    public sealed class Held { public int Id, Side; public double Units, Price, Stop, Target; public long Time; public string Note; }

    /// What the trading needs from the platform. Times are UTC seconds.
    public interface IPlatform
    {
        /// Finished bars of this length, oldest first, at least `count` when there are that many. `now` is when the current one opened.
        Series Load(int count, long sec, out long now);
        long Now { get; } bool Testing { get; } string Symbol { get; }
        double Bid { get; } double Ask { get; } double Equity { get; } double Balance { get; }
        /// Units that lose this much money over this distance, rounded down to what the broker trades. 0 when too small.
        double UnitsFor(double money, double distance);
        double RoundUnits(double units);
        List<Held> Mine();
        bool Open(int side, double units, double stop, double target, string note);
        bool Move(int id, double stop, double target);
        bool Reduce(int id, double units);
        bool Close(int id);
        /// How many trades this robot opened since then, finished ones included, adds left out.
        int EntriesSince(long t);
        /// Result of every trade on the account closed since then.
        double ClosedSince(long t);
        /// What the account would still lose if every open trade hit its stop now.
        double OpenRisk();
        void Say(string text);
    }

    public sealed class GuardSettings { public double Size, DailyPct, TotalPct, StopAt = 0.8; public int Zone = 4; public bool On => Size > 0 && (DailyPct > 0 || TotalPct > 0); }

    public sealed class Engine
    {
        readonly Strategy s; readonly IPlatform p; readonly GuardSettings g; readonly double riskPct;
        long lastBar = -1, slot = -1; int tradeId = -1; bool[] done; bool fresh = true;
        long day = -1; double dayStart; bool dayLocked, totalLocked; string lastSkip = "";
        public Engine(Strategy strategy, IPlatform platform, double risk, GuardSettings guard) { s = strategy; p = platform; g = guard; riskPct = risk > 0 ? risk : s.RiskPct; }
        public long SourceSec => Math.Min(s.BaseSec, 3600);
        double Exit(int side) => side > 0 ? p.Bid : p.Ask;
        static double Num(string note, string key) { foreach (var x in (note ?? "").Split(';')) if (x.StartsWith(key + "=", StringComparison.Ordinal) && double.TryParse(x.Substring(key.Length + 1), NumberStyles.Float, CultureInfo.InvariantCulture, out var v)) return v; return 0; }
        static string F(double x) => x.ToString("0.##########", CultureInfo.InvariantCulture);

        sealed class Trade { public Held First; public List<Held> All; public int Side; public double Units, Avg, Entry, Risk, FirstUnits, Mfe, Mae; public long Since; }
        Trade Read()
        {
            var all = p.Mine();
            if (all.Count == 0) return null;
            var f = all.Find(x => Num(x.Note, "s") > 0) ?? all[0];
            var t = new Trade { First = f, All = all, Side = f.Side, Entry = f.Price, FirstUnits = Num(f.Note, "u") > 0 ? Num(f.Note, "u") : f.Units, Since = Clock.Floor(f.Time, s.BaseSec) * s.BaseSec };
            double sum = 0; foreach (var x in all) { t.Units += x.Units; sum += x.Units * x.Price; }
            t.Avg = sum / t.Units;
            double stop = Num(f.Note, "s"), risk = (f.Price - stop) * f.Side;
            t.Risk = stop > 0 && risk > 0 ? risk : Num(f.Note, "k") > 0 ? Num(f.Note, "k") : Math.Abs(f.Price - f.Stop);
            t.Mfe = t.Mae = f.Price;
            return t;
        }
        void CloseAll(Trade t, string why) { foreach (var x in t.All) if (p.Close(x.Id)) p.Say("Closed: " + why); }

        /// Prop firm guard. Counts open losses, for the whole account.
        bool Stopped()
        {
            if (!g.On) return false;
            long now = p.Now, today = Clock.Floor(now + Clock.Offset(g.Zone, now), Clock.Day);
            if (today != day)
            {
                long midnight = today * Clock.Day - Clock.Offset(g.Zone, now);
                // On a restart part-way through the day, the balance at midnight is rebuilt from the closed trades.
                double start = p.Balance - p.ClosedSince(midnight);
                dayStart = day < 0 ? start : Math.Max(start, p.Equity); day = today;
                if (dayLocked) p.Say("A new day has started. Trading again.");
                dayLocked = false;
            }
            double e = p.Equity;
            if (!totalLocked && g.TotalPct > 0 && e <= g.Size * (1 - g.TotalPct * g.StopAt / 100)) { totalLocked = true; p.Say("Stopped before the total loss limit. Nothing trades until you restart the robot with new settings."); }
            else if (!dayLocked && g.DailyPct > 0 && e <= dayStart - g.Size * g.DailyPct * g.StopAt / 100) { dayLocked = true; p.Say("Stopped before the daily loss limit. Trading resumes at the firm's midnight."); }
            return dayLocked || totalLocked;
        }
        bool GuardAllows(double risk)
        {
            if (!g.On) return true;
            double floor = double.NegativeInfinity;
            if (g.DailyPct > 0) floor = dayStart - g.Size * g.DailyPct * g.StopAt / 100;
            if (g.TotalPct > 0) floor = Math.Max(floor, g.Size * (1 - g.TotalPct * g.StopAt / 100));
            return p.Equity - p.OpenRisk() - risk >= floor - 1e-9 * p.Equity;
        }

        public void Tick()
        {
            var t = Read();
            if (Stopped() && t != null) { CloseAll(t, "prop firm guard"); return; }
            if (t != null && s.Legs.Count > 0) Legs(t);
            long open = Clock.Floor(p.Now, SourceSec);
            if (open == slot) return;
            slot = open;
            Bar();
        }

        void Legs(Trade t)
        {
            if (tradeId != t.First.Id)
            {
                // A trade this run did not open. Levels that price has already met since the entry count as done.
                tradeId = t.First.Id; done = new bool[s.Legs.Count];
                Since(t, p.Load(s.Need, SourceSec, out _), long.MaxValue);
                for (int k = 0; k < done.Length; k++) { double level = t.Entry + t.Side * s.Legs[k].AtR * t.Risk; done[k] = s.Legs[k].AtR > 0 ? (t.Mfe - level) * t.Side >= 0 : (t.Mae - level) * t.Side <= 0; }
            }
            for (int k = 0; k < done.Length; k++)
            {
                var l = s.Legs[k]; double level = t.Entry + t.Side * l.AtR * t.Risk, price = Exit(t.Side);
                if (done[k] || (l.AtR > 0 ? (price - level) * t.Side < 0 : (price - level) * t.Side > 0)) continue;
                // Marked first, so a refused order is reported once and never repeated on every tick.
                done[k] = true;
                double units = p.RoundUnits(l.Add ? t.FirstUnits * l.Part : Math.Min(t.FirstUnits * l.Part, t.Units));
                if (units <= 0) { p.Say("Skipped a partial or add: it is below the broker's smallest size."); continue; }
                if (l.Add) p.Open(t.Side, units, t.First.Stop, t.First.Target, "add");
                else if (units >= t.Units - 1e-9) { CloseAll(t, "target"); return; }
                else { double left = units; foreach (var x in t.All) { if (left <= 1e-9) break; double part = Math.Min(left, x.Units); if (part >= x.Units - 1e-9 ? p.Close(x.Id) : p.Reduce(x.Id, part)) left -= part; else break; } }
                int id = t.First.Id; t = Read();
                if (t == null) return;
                // Taking profit can close the first entry of several. The levels already met stay met.
                if (t.First.Id != id) tradeId = t.First.Id;
            }
        }
        static int Since(Trade t, Series b, long after) { int held = 0; for (int k = 0; k < b.N; k++) if (b.T[k] >= t.Since) { held++; t.Mfe = t.Side > 0 ? Math.Max(t.Mfe, b.H[k]) : Math.Min(t.Mfe, b.L[k]); t.Mae = t.Side > 0 ? Math.Min(t.Mae, b.L[k]) : Math.Max(t.Mae, b.H[k]); } return held; }

        /// cTrader's 4-hour and daily bars start at the broker's own hour, so those are built from hours, on UTC like the app.
        Series Bars()
        {
            var b = p.Load(s.Need * (int)(s.BaseSec / SourceSec), SourceSec, out long now);
            if (s.BaseSec == SourceSec) return b;
            var o = new Series { Sec = s.BaseSec };
            for (int i = 0; i < b.N; i++) { long t = Clock.Floor(b.T[i], s.BaseSec) * s.BaseSec; if (o.N > 0 && o.T[o.N - 1] == t) o.Extend(b.H[i], b.L[i], b.C[i], b.V[i]); else o.Add(t, b.O[i], b.H[i], b.L[i], b.C[i], b.V[i]); }
            while (o.N > 0 && o.T[o.N - 1] + s.BaseSec > now) o.DropLast();
            return o;
        }
        void Skip(string why) { if (why != lastSkip) p.Say(why); lastSkip = why; }

        void Bar()
        {
            var b = Bars();
            if (b.N < 2) return;
            int i = b.N - 1; long closed = b.T[i] + s.BaseSec, now = p.Now;
            if (b.T[i] <= lastBar) return;
            lastBar = b.T[i];
            bool first = fresh; fresh = false;
            s.Evaluate(b);
            var t = Read();
            if (t != null)
            {
                int held = Since(t, b, 0); double stop = t.First.Stop, bestR = t.Risk > 0 ? (t.Mfe - t.Entry) * t.Side / t.Risk : 0;
                if (s.BreakevenR > 0 && bestR >= s.BreakevenR && (t.Avg - stop) * t.Side > 0) stop = t.Avg;
                if (s.Has("trail") && bestR >= s.TrailAfterR) { double d = s.Distance("trail", t.Side, i, t.Entry, t.Risk, true), x = t.Mfe - t.Side * d; if (d > 0 && (x - stop) * t.Side > 0) stop = x; }
                string why = s.Exit(t.Side, i) ? "exit rule" : s.MaxBars > 0 && held >= s.MaxBars ? "time" : s.CloseAtSessionEnd && !s.HoursOk(closed) ? "session end" : s.CloseBeforeNews && News.Ahead(p.Symbol, closed, Math.Max(s.NewsPad, s.BaseSec)) ? "news ahead" : "";
                if (why == "" && (stop - t.First.Stop) * t.Side > t.Entry * 1e-9)
                {
                    if ((Exit(t.Side) - stop) * t.Side <= 0) why = "price is past the new stop";
                    else foreach (var x in t.All) p.Move(x.Id, stop, x.Target);
                }
                if (why != "") CloseAll(t, why);
                return;
            }
            if (first || dayLocked || totalLocked || !s.HoursOk(closed)) return;
            // After a pause the last signal may be old. A late entry is a different trade from the one that was tested.
            if (!p.Testing && now - closed > Math.Min(60, s.BaseSec / 2)) return;
            if (s.NewsPad > 0 && News.Near(p.Symbol, closed, s.NewsPad) || s.CloseBeforeNews && News.Ahead(p.Symbol, closed, Math.Max(s.NewsPad, s.BaseSec))) return;
            bool up = s.Long(i), down = s.Short(i);
            if (up == down || s.MaxTrades > 0 && p.EntriesSince(Clock.Floor(closed, Clock.Day) * Clock.Day) >= s.MaxTrades) return;
            Enter(up ? 1 : -1, i);
        }
        void Enter(int side, int i)
        {
            double quote = side > 0 ? p.Ask : p.Bid, risk = s.Distance("stop", side, i, quote, double.NaN, false);
            if (!(risk > quote * 1e-6) || double.IsInfinity(risk) || quote - side * risk <= 0) { Skip("Signal skipped: no usable stop."); return; }
            double target = 0;
            if (s.Has("target")) { double d = s.Distance("target", side, i, quote, risk, true); if (!(d > 0) || double.IsInfinity(d)) { Skip("Signal skipped: no usable target."); return; } target = quote + side * d; }
            double money = p.Equity * riskPct / 100;
            if (!GuardAllows(money)) { Skip("Signal skipped: if it lost, the account would pass the prop firm guard's level."); return; }
            double units = p.UnitsFor(money * s.FirstShare, risk);
            if (units <= 0) { Skip("Signal skipped: this risk is below the broker's smallest size for this stop."); return; }
            double stop = quote - side * risk;
            if (!p.Open(side, units, stop, target, "s=" + F(stop) + ";u=" + F(units) + ";k=" + F(risk))) return;
            lastSkip = "";
            var t = Read();
            if (t != null) { tradeId = t.First.Id; done = new bool[s.Legs.Count]; }
        }
    }
}
