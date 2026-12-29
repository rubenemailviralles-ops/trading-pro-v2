// Reads the line of text exported by Trading Pro and works out its rules on a series of bars.
// The indicators are ports of packages/core/src/indicators, so both give the same numbers. NaN means "no value yet".
using System;
using System.Collections.Generic;
using System.Globalization;

namespace TradingPro
{
    public sealed class Series
    {
        public long Sec;
        public List<long> T = new();
        public List<double> O = new(), H = new(), L = new(), C = new(), V = new();
        public int N => T.Count;
        public void Add(long t, double o, double h, double l, double c, double v) { T.Add(t); O.Add(o); H.Add(h); L.Add(l); C.Add(c); V.Add(v); }
        public void Extend(double h, double l, double c, double v) { int k = N - 1; H[k] = Math.Max(H[k], h); L[k] = Math.Min(L[k], l); C[k] = c; V[k] += v; }
        public void DropLast() { int k = N - 1; T.RemoveAt(k); O.RemoveAt(k); H.RemoveAt(k); L.RemoveAt(k); C.RemoveAt(k); V.RemoveAt(k); }
    }

    public static class Clock
    {
        public const long Day = 86400;
        public static long Floor(long a, long b) { long q = a / b; return a % b != 0 && (a < 0) != (b < 0) ? q - 1 : q; }
        static long Utc(int y, int m, int d, int h) => (long)(new DateTime(y, m, d, h, 0, 0, DateTimeKind.Utc) - DateTime.UnixEpoch).TotalSeconds;
        public static int Weekday(long t) => (int)((Floor(t, Day) + 4) % 7);
        static int Sunday(int y, int m, int n) { if (n > 0) return 1 + (7 - Weekday(Utc(y, m, 1, 0))) % 7 + (n - 1) * 7; int last = DateTime.DaysInMonth(y, m); return last - Weekday(Utc(y, m, last, 0)); }
        /// Seconds to add to UTC. 0 UTC, 1 London, 2 New York, 3 Tokyo, 4 Prague.
        public static long Offset(int zone, long t)
        {
            if (zone == 3) return 9 * 3600;
            if (zone == 0) return 0;
            int y = DateTime.UnixEpoch.AddSeconds(t).Year;
            if (zone == 2) return t >= Utc(y, 3, Sunday(y, 3, 2), 7) && t < Utc(y, 11, Sunday(y, 11, 1), 6) ? -4 * 3600 : -5 * 3600;
            long summer = t >= Utc(y, 3, Sunday(y, 3, -1), 1) && t < Utc(y, 10, Sunday(y, 10, -1), 1) ? 3600 : 0;
            return zone == 4 ? summer + 3600 : summer;
        }
        public static int Minute(int zone, long t) { long x = t + Offset(zone, t); return (int)((x - Floor(x, Day) * Day) / 60); }
        public static bool InWindow(int m, int from, int to) => from <= to ? m >= from && m < to : m >= from || m < to;
        public static bool InSession(int zone, int from, int to, long t) { int d = Weekday(t + Offset(zone, t)); return d != 0 && d != 6 && InWindow(Minute(zone, t), from, to); }
    }

    static class Ind
    {
        const double NA = double.NaN;
        static bool Ok(double x) => !double.IsNaN(x);
        public static double[] Blank(int n) { var a = new double[n]; Array.Fill(a, NA); return a; }
        static int First(double[] x) { int i = 0; while (i < x.Length && !Ok(x[i])) i++; return i; }
        public static double[] Sma(double[] x, int len) { var o = Blank(x.Length); int s = First(x); double sum = 0; for (int i = s; i < x.Length; i++) { sum += x[i]; if (i - s >= len) sum -= x[i - len]; if (i - s >= len - 1) o[i] = sum / len; } return o; }
        static double[] Smooth(double[] x, int len, double alpha) { var o = Blank(x.Length); int s = First(x); double sum = 0, prev = 0; for (int i = s; i < x.Length; i++) { int k = i - s; if (k < len - 1) { sum += x[i]; continue; } prev = k == len - 1 ? (sum + x[i]) / len : prev + alpha * (x[i] - prev); o[i] = prev; } return o; }
        public static double[] Ema(double[] x, int len) => Smooth(x, len, 2.0 / (len + 1));
        public static double[] Rma(double[] x, int len) => Smooth(x, len, 1.0 / len);
        public static double[] Wma(double[] x, int len) { var o = Blank(x.Length); double den = len * (len + 1) / 2.0; for (int i = First(x) + len - 1; i < x.Length; i++) { double sum = 0; for (int k = 0; k < len; k++) sum += x[i - k] * (len - k); o[i] = sum / den; } return o; }
        public static double[] Stdev(double[] x, int len) { var m = Sma(x, len); var o = Blank(x.Length); for (int i = First(m); i < x.Length; i++) { double s = 0; for (int k = i - len + 1; k <= i; k++) s += (x[k] - m[i]) * (x[k] - m[i]); o[i] = Math.Sqrt(s / len); } return o; }
        public static double[] Rsi(double[] x, int len) { int n = x.Length; var up = Blank(n); var dn = Blank(n); for (int i = 1; i < n; i++) { double d = x[i] - x[i - 1]; if (Ok(d)) { up[i] = d > 0 ? d : 0; dn[i] = d < 0 ? -d : 0; } } var u = Rma(up, len); var w = Rma(dn, len); var o = Blank(n); for (int i = 0; i < n; i++) if (Ok(u[i])) o[i] = w[i] == 0 ? (u[i] == 0 ? 50 : 100) : 100 - 100 / (1 + u[i] / w[i]); return o; }
        static double[] Tr(Series s) { var o = new double[s.N]; for (int i = 0; i < s.N; i++) o[i] = i == 0 ? s.H[0] - s.L[0] : Math.Max(s.H[i], s.C[i - 1]) - Math.Min(s.L[i], s.C[i - 1]); return o; }
        public static double[] Atr(Series s, int len) => Rma(Tr(s), len);
        public static double[] Extreme(double[] x, int len, int sign) { int n = x.Length, head = 0, tail = 0, s = First(x); var o = Blank(n); var q = new int[n + 1]; for (int i = s; i < n; i++) { while (tail > head && sign * x[q[tail - 1]] <= sign * x[i]) tail--; q[tail++] = i; if (q[head] <= i - len) head++; if (i - s >= len - 1) o[i] = x[q[head]]; } return o; }
        public static double[] Change(double[] x, int len) { var o = Blank(x.Length); for (int i = len; i < x.Length; i++) o[i] = x[i] - x[i - len]; return o; }
        public static double[] Roc(double[] x, int len) { var o = Blank(x.Length); for (int i = len; i < x.Length; i++) o[i] = (x[i] / x[i - len] - 1) * 100; return o; }
        public static double[] Zip(double[] a, double[] b, Func<double, double, double> f) { var o = new double[a.Length]; for (int i = 0; i < o.Length; i++) o[i] = f(a[i], b[i]); return o; }
        public static double[] Macd(double[] x, int fast, int slow) => Zip(Ema(x, fast), Ema(x, slow), (p, q) => p - q);
        public static double[] Band(double[] x, int len, double mult) => Zip(Sma(x, len), Stdev(x, len), (m, d) => m + mult * d);
        public static double[] StochK(Series s, int len, int smoothing) { var hh = Extreme(s.H.ToArray(), len, 1); var ll = Extreme(s.L.ToArray(), len, -1); var raw = Blank(s.N); for (int i = 0; i < s.N; i++) if (Ok(hh[i])) raw[i] = hh[i] == ll[i] ? 50 : (s.C[i] - ll[i]) / (hh[i] - ll[i]) * 100; return Sma(raw, smoothing); }
        public static double[] Dmi(Series s, int len, int which)
        {
            int n = s.N; var r = Tr(s); if (n > 0) r[0] = NA; var p = Blank(n); var m = Blank(n);
            for (int i = 1; i < n; i++) { double up = s.H[i] - s.H[i - 1], dn = s.L[i - 1] - s.L[i]; p[i] = up > dn && up > 0 ? up : 0; m[i] = dn > up && dn > 0 ? dn : 0; }
            var a = Rma(r, len); var ps = Rma(p, len); var ms = Rma(m, len); var plus = new double[n]; var minus = new double[n]; var dx = new double[n];
            for (int i = 0; i < n; i++) { double u = a[i] == 0 ? 0 : 100 * ps[i] / a[i], d = a[i] == 0 ? 0 : 100 * ms[i] / a[i], t = u + d; plus[i] = u; minus[i] = d; dx[i] = t == 0 ? 0 : 100 * Math.Abs(u - d) / t; }
            return which == 0 ? Rma(dx, len) : which == 1 ? plus : minus;
        }
        public static double[] Supertrend(Series s, double mult, int len, bool direction)
        {
            var a = Atr(s, len); var o = Blank(s.N); double up = NA, lo = NA; int d = 1;
            for (int i = 0; i < s.N; i++)
            {
                if (!Ok(a[i])) continue;
                double mid = (s.H[i] + s.L[i]) / 2, bu = mid + mult * a[i], bl = mid - mult * a[i], pc = i > 0 ? s.C[i - 1] : s.C[i];
                double nu = !Ok(up) || bu < up || pc > up ? bu : up, nl = !Ok(lo) || bl > lo || pc < lo ? bl : lo;
                if (Ok(up)) d = d == 1 ? (s.C[i] < nl ? -1 : 1) : s.C[i] > nu ? 1 : -1;
                up = nu; lo = nl; o[i] = direction ? d : d == 1 ? lo : up;
            }
            return o;
        }
        public static double[] Vwap(Series s) { var o = new double[s.N]; long day = -1; double pv = 0, vol = 0; for (int i = 0; i < s.N; i++) { long d = Clock.Floor(s.T[i], Clock.Day); if (d != day) { day = d; pv = 0; vol = 0; } double w = s.V[i] > 0 ? s.V[i] : 1e-9; pv += (s.H[i] + s.L[i] + s.C[i]) / 3 * w; vol += w; o[i] = pv / vol; } return o; }
        public static double[] DayLevel(Series s, int which)
        {
            var o = Blank(s.N); long day = -1; double h = NA, l = NA, ph = NA, pl = NA, pc = NA, op = NA;
            for (int i = 0; i < s.N; i++) { long d = Clock.Floor(s.T[i], Clock.Day); if (d != day) { if (day != -1) { ph = h; pl = l; pc = s.C[i - 1]; } day = d; h = s.H[i]; l = s.L[i]; op = s.O[i]; } else { h = Math.Max(h, s.H[i]); l = Math.Min(l, s.L[i]); } o[i] = which == 0 ? ph : which == 1 ? pl : which == 2 ? pc : op; }
            return o;
        }
        public static double[] WindowRange(Series s, int from, int to, int zone, bool high)
        {
            var o = Blank(s.N); double h = 0, l = 0, dh = NA, dl = NA; bool building = false;
            for (int i = 0; i < s.N; i++)
            {
                if (Clock.InWindow(Clock.Minute(zone, s.T[i]), from, to)) { if (!building) { building = true; h = s.H[i]; l = s.L[i]; } h = Math.Max(h, s.H[i]); l = Math.Min(l, s.L[i]); dh = dl = NA; if (!Clock.InWindow(Clock.Minute(zone, s.T[i] + s.Sec), from, to)) { dh = h; dl = l; building = false; } }
                else if (building) { dh = h; dl = l; building = false; }
                o[i] = high ? dh : dl;
            }
            return o;
        }
        public static double[] Streak(double[] x, int len, int sign) { var o = new double[x.Length]; int run = 0; for (int i = 0; i < x.Length; i++) { run = i > 0 && sign * (x[i] - x[i - 1]) > 0 ? run + 1 : 0; o[i] = run >= len ? 1 : 0; } return o; }
        public static double[] Within(double[] x, int len) { var o = new double[x.Length]; int last = int.MinValue / 2; for (int i = 0; i < x.Length; i++) { if (x[i] == 1) last = i; o[i] = i - last < len ? 1 : 0; } return o; }
        public static double[] Prev(double[] x, int n) { var o = Blank(x.Length); for (int i = n; i < x.Length; i++) o[i] = x[i - n]; return o; }
        public static double[] Cross(double[] a, double[] b, bool up) { var o = new double[a.Length]; for (int i = 1; i < o.Length; i++) o[i] = (up ? a[i] > b[i] && a[i - 1] <= b[i - 1] : a[i] < b[i] && a[i - 1] >= b[i - 1]) ? 1 : 0; return o; }
        /// Bigger bars, and for each base bar the last bigger one that had closed by then.
        public static (Series, int[]) Resample(Series s, long sec)
        {
            var o = new Series { Sec = sec }; var index = new int[s.N]; long anchor = sec % 604800 == 0 ? 4 * Clock.Day : 0, cur = long.MinValue;
            for (int i = 0; i < s.N; i++) { long b = Clock.Floor(s.T[i] - anchor, sec); if (b != cur) { cur = b; o.Add(b * sec + anchor, s.O[i], s.H[i], s.L[i], s.C[i], s.V[i]); } else o.Extend(s.H[i], s.L[i], s.C[i], s.V[i]); index[i] = o.T[o.N - 1] + sec <= s.T[i] + s.Sec ? o.N - 1 : o.N - 2; }
            return (o, index);
        }
    }

    public sealed class Leg { public bool Add; public double Part, AtR; }

    public sealed class Strategy
    {
        public long BaseSec, NewsPad; public double RiskPct, BreakevenR, TrailAfterR, FirstShare; public int Need, MaxBars, MaxTrades; public bool CloseAtSessionEnd, CloseBeforeNews;
        public readonly List<Leg> Legs = new();
        readonly List<string[]> nodes = new(); readonly List<int[]> sessions = new(); readonly Dictionary<string, string[]> dists = new();
        int[] window, days, rules; int dayZone;
        double[][] v;
        static double D(string s) => double.Parse(s, NumberStyles.Float, CultureInfo.InvariantCulture);
        static int I(string s) => int.Parse(s, NumberStyles.Integer, CultureInfo.InvariantCulture);

        static string Checksum(string s) { uint h = 2166136261; foreach (char c in s) h = unchecked((h ^ c) * 16777619); if (h == 0) return "0"; string o = ""; for (; h > 0; h /= 36) o = "0123456789abcdefghijklmnopqrstuvwxyz"[(int)(h % 36)] + o; return o; }
        public static Strategy Parse(string code)
        {
            code = (code ?? "").Trim();
            int cut = code.LastIndexOf(";c,", StringComparison.Ordinal);
            if (!code.StartsWith("TP1;", StringComparison.Ordinal)) throw new FormatException("Paste the strategy line from Trading Pro: Export, then cTrader. It starts with TP1.");
            if (cut < 0 || Checksum(code.Substring(0, cut)) != code.Substring(cut + 3)) throw new FormatException("The strategy line is incomplete or was changed. Copy it again from Trading Pro.");
            var s = new Strategy();
            foreach (var part in code.Substring(0, cut).Split(';'))
            {
                var p = part.Split(',');
                switch (p[0])
                {
                    case "h": s.BaseSec = I(p[1]); s.RiskPct = D(p[2]); s.Need = I(p[3]); s.BreakevenR = D(p[4]); s.MaxBars = I(p[5]); s.MaxTrades = I(p[6]); s.CloseAtSessionEnd = p[7] == "1"; s.CloseBeforeNews = p[8] == "1"; s.NewsPad = I(p[9]); s.TrailAfterR = D(p[10]); s.FirstShare = D(p[11]); break;
                    case "n": s.nodes.Add(p); break;
                    case "r": s.rules = new[] { I(p[1]), I(p[2]), I(p[3]), I(p[4]) }; break;
                    case "d": s.dists[p[1]] = p; break;
                    case "s": s.sessions.Add(new[] { I(p[1]), I(p[2]), I(p[3]) }); break;
                    case "w": s.window = new[] { I(p[1]), I(p[2]), I(p[3]) }; break;
                    case "y": s.dayZone = I(p[1]); s.days = Array.ConvertAll(p[2].Split('.'), I); break;
                    case "l": s.Legs.Add(new Leg { Add = p[1] == "add", Part = D(p[2]), AtR = D(p[3]) }); break;
                    case "TP1": break;
                    default: throw new FormatException("This strategy needs a newer Trading Pro robot. Download it again.");
                }
            }
            if (s.rules == null || !s.dists.ContainsKey("stop")) throw new FormatException("The strategy line has no stop, so it can't trade.");
            return s;
        }

        /// Works out every step on finished bars. Read the results through the functions below.
        public void Evaluate(Series b)
        {
            v = new double[nodes.Count][];
            var by = new Dictionary<long, (Series s, int[] index)> { [b.Sec] = (b, null) };
            Series At(long sec) { if (!by.TryGetValue(sec, out var x)) by[sec] = x = Ind.Resample(b, sec); return x.s; }
            for (int k = 0; k < nodes.Count; k++) { var p = nodes[k]; long sec = long.Parse(p[1], CultureInfo.InvariantCulture); v[k] = Node(p, At(sec), p[2] == "on" ? Index(by, At, sec, I(p[4]), b) : null); }
        }
        static int[] Index(Dictionary<long, (Series s, int[] index)> by, Func<long, Series> at, long from, long to, Series b)
        {
            at(to);
            if (from == b.Sec) return by[to].index;
            // A bigger bar inside a bigger bar: line them up through their own times.
            var small = at(from); return Ind.Resample(small, to).Item2;
        }
        double[] Node(string[] p, Series s, int[] index)
        {
            double[] A(int i) => v[I(p[2 + i])]; int N(int i) => I(p[2 + i]); double F(int i) => D(p[2 + i]);
            double[] Test(Func<double, double, bool> f) => Ind.Zip(A(1), A(2), (x, y) => f(x, y) ? 1 : 0);
            switch (p[2])
            {
                case "num": { var o = new double[s.N]; Array.Fill(o, F(1)); return o; }
                case "open": return s.O.ToArray(); case "high": return s.H.ToArray(); case "low": return s.L.ToArray(); case "close": return s.C.ToArray(); case "volume": return s.V.ToArray();
                case "hl2": return Ind.Zip(s.H.ToArray(), s.L.ToArray(), (h, l) => (h + l) / 2);
                case "hlc3": return Ind.Zip(Ind.Zip(s.H.ToArray(), s.L.ToArray(), (h, l) => h + l), s.C.ToArray(), (x, c) => (x + c) / 3);
                case "neg": return Array.ConvertAll(A(1), x => -x);
                case "not": return Array.ConvertAll(A(1), x => x == 1 ? 0.0 : 1.0);
                case "prev": return Ind.Prev(A(1), N(2));
                case "on": { var inner = A(1); var o = new double[s.N]; for (int i = 0; i < o.Length; i++) o[i] = index[i] < 0 ? double.NaN : inner[index[i]]; return o; }
                case "add": return Ind.Zip(A(1), A(2), (x, y) => x + y); case "sub": return Ind.Zip(A(1), A(2), (x, y) => x - y); case "mul": return Ind.Zip(A(1), A(2), (x, y) => x * y); case "div": return Ind.Zip(A(1), A(2), (x, y) => y == 0 ? double.NaN : x / y);
                case "gt": return Test((x, y) => x > y); case "lt": return Test((x, y) => x < y); case "ge": return Test((x, y) => x >= y); case "le": return Test((x, y) => x <= y); case "eq": return Test((x, y) => x == y); case "ne": return Test((x, y) => !double.IsNaN(x) && !double.IsNaN(y) && x != y);
                case "and": return Test((x, y) => x == 1 && y == 1); case "or": return Test((x, y) => x == 1 || y == 1); case "up": return Ind.Cross(A(1), A(2), true); case "down": return Ind.Cross(A(1), A(2), false);
                case "sma": return Ind.Sma(A(1), N(2)); case "ema": return Ind.Ema(A(1), N(2)); case "wma": return Ind.Wma(A(1), N(2)); case "rma": return Ind.Rma(A(1), N(2)); case "rsi": return Ind.Rsi(A(1), N(2)); case "stdev": return Ind.Stdev(A(1), N(2));
                case "atr": return Ind.Atr(s, N(1)); case "highest": return Ind.Extreme(A(1), N(2), 1); case "lowest": return Ind.Extreme(A(1), N(2), -1); case "change": return Ind.Change(A(1), N(2)); case "roc": return Ind.Roc(A(1), N(2));
                case "macd": return Ind.Macd(A(1), N(2), N(3)); case "macd_signal": return Ind.Ema(Ind.Macd(A(1), N(2), N(3)), N(4)); case "macd_hist": { var m = Ind.Macd(A(1), N(2), N(3)); return Ind.Zip(m, Ind.Ema(m, N(4)), (x, y) => x - y); }
                case "bb_upper": return Ind.Band(A(1), N(2), F(3)); case "bb_lower": return Ind.Band(A(1), N(2), -F(3));
                case "stoch_k": return Ind.StochK(s, N(1), N(2)); case "stoch_d": return Ind.Sma(Ind.StochK(s, N(1), N(2)), N(3));
                case "adx": return Ind.Dmi(s, N(1), 0); case "plus_di": return Ind.Dmi(s, N(1), 1); case "minus_di": return Ind.Dmi(s, N(1), 2);
                case "supertrend": return Ind.Supertrend(s, F(1), N(2), false); case "supertrend_dir": return Ind.Supertrend(s, F(1), N(2), true);
                case "vwap": return Ind.Vwap(s); case "prev_day_high": return Ind.DayLevel(s, 0); case "prev_day_low": return Ind.DayLevel(s, 1); case "prev_day_close": return Ind.DayLevel(s, 2); case "day_open": return Ind.DayLevel(s, 3);
                case "range_high": return Ind.WindowRange(s, N(1), N(2), N(3), true); case "range_low": return Ind.WindowRange(s, N(1), N(2), N(3), false);
                case "abs": return Array.ConvertAll(A(1), Math.Abs); case "min": return Ind.Zip(A(1), A(2), Math.Min); case "max": return Ind.Zip(A(1), A(2), Math.Max);
                case "rising": return Ind.Streak(A(1), N(2), 1); case "falling": return Ind.Streak(A(1), N(2), -1); case "within": return Ind.Within(A(1), N(2));
                default: throw new FormatException("This strategy uses \"" + p[2] + "\", which needs a newer Trading Pro robot. Download it again.");
            }
        }
        bool Rule(int which, int i) => rules[which] >= 0 && v[rules[which]][i] == 1;
        public bool Long(int i) => Rule(0, i);
        public bool Short(int i) => Rule(1, i);
        public bool Exit(int side, int i) => Rule(side > 0 ? 2 : 3, i);
        public bool Has(string dist) => dists.ContainsKey(dist);
        public double Distance(string dist, int side, int i, double entry, double risk, bool favourable)
        {
            var d = dists[dist];
            switch (d[2])
            {
                case "price": return v[I(d[3])][i];
                case "pct": return entry * D(d[3]) / 100;
                case "r": return risk * D(d[3]);
                default: int k = I(d[side > 0 ? 3 : 4]); return k < 0 ? double.NaN : (v[k][i] - entry) * side * (favourable ? 1 : -1);
            }
        }
        public double[] Values(int node) => v[node];
        public int StopNode => I(dists["stop"][3]);
        public int LongNode => rules[0];
        public bool HoursOk(long t)
        {
            if (sessions.Count > 0 && !sessions.Exists(s => Clock.InSession(s[0], s[1], s[2], t))) return false;
            if (window != null && !Clock.InWindow(Clock.Minute(window[0], t), window[1], window[2])) return false;
            return days == null || Array.IndexOf(days, Clock.Weekday(t + Clock.Offset(dayZone, t))) >= 0;
        }
    }
}
