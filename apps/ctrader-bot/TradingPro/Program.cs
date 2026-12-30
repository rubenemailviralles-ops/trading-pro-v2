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
        // ---------- More building blocks, ports of indicators/more.ts
        static double[] Windows(double[] x, int len, Func<int, double> f) { var o = Blank(x.Length); for (int i = First(x) + len - 1; i < x.Length; i++) o[i] = f(i); return o; }
        public static double[] Iff(double[] c, double[] a, double[] b) { var o = new double[c.Length]; for (int i = 0; i < o.Length; i++) o[i] = c[i] == 1 ? a[i] : b[i]; return o; }
        public static double[] Cum(double[] x) { var o = Blank(x.Length); double sum = 0; for (int i = First(x); i < x.Length; i++) { if (Ok(x[i])) sum += x[i]; o[i] = sum; } return o; }
        public static double[] DaySum(Series s, double[] x) { var o = new double[s.N]; long day = -1; double sum = 0; for (int i = 0; i < s.N; i++) { long d = Clock.Floor(s.T[i], Clock.Day); if (d != day) { day = d; sum = 0; } if (Ok(x[i])) sum += x[i]; o[i] = sum; } return o; }
        public static double[] BarNumber(int n) { var o = new double[n]; for (int i = 0; i < n; i++) o[i] = i; return o; }
        public static double[] MeanDev(double[] x, int len) => Windows(x, len, i => { double m = 0, d = 0; for (int k = i - len + 1; k <= i; k++) m += x[k]; m /= len; for (int k = i - len + 1; k <= i; k++) d += Math.Abs(x[k] - m); return d / len; });
        public static double[] LinReg(double[] x, int len, int back) { double mx = (len - 1) / 2.0, sxx = (double)len * ((double)len * len - 1) / 12; return Windows(x, len, i => { double my = 0, sxy = 0; for (int k = 0; k < len; k++) my += x[i - len + 1 + k]; my /= len; for (int k = 0; k < len; k++) sxy += (k - mx) * (x[i - len + 1 + k] - my); return my + (sxx > 0 ? sxy / sxx : 0) * (len - 1 - back - mx); }); }
        public static double[] Correl(double[] x, double[] y, int len)
        {
            var o = Blank(x.Length);
            for (int i = Math.Max(First(x), First(y)) + len - 1; i < x.Length; i++)
            {
                double mx = 0, my = 0, a = 0, b = 0, c = 0; for (int k = i - len + 1; k <= i; k++) { mx += x[k]; my += y[k]; } mx /= len; my /= len;
                for (int k = i - len + 1; k <= i; k++) { double p = x[k] - mx, q = y[k] - my; a += p * q; b += p * p; c += q * q; }
                if (b > 0 && c > 0) o[i] = a / Math.Sqrt(b * c);
            }
            return o;
        }
        public static double[] PercentRank(double[] x, int len) => Windows(x, len + 1, i => { int c = 0; for (int k = 1; k <= len; k++) if (x[i - k] <= x[i]) c++; return (double)c / len * 100; });
        public static double[] Percentile(double[] x, int len, double pct) { int want = Math.Min(len, Math.Max(1, (int)Math.Ceiling(pct / 100 * len))); return Windows(x, len, i => { var w = new double[len]; Array.Copy(x, i - len + 1, w, 0, len); Array.Sort(w); return w[want - 1]; }); }
        public static double[] UpDown(double[] x) { var o = Blank(x.Length); int r = 0, s = First(x); for (int i = s; i < x.Length; i++) { if (i == s || x[i] == x[i - 1]) r = 0; else if (x[i] > x[i - 1]) r = r <= 0 ? 1 : r + 1; else r = r >= 0 ? -1 : r - 1; o[i] = r; } return o; }
        public static double[] Age(double[] x, int len, int sign) { var e = Extreme(x, len, sign); var o = Blank(x.Length); for (int i = 0; i < x.Length; i++) if (Ok(e[i])) { int k = 0; while (x[i - k] != e[i]) k++; o[i] = k; } return o; }
        public static double[] SameTime(Series s, double[] x, int days)
        {
            var o = Blank(s.N); var last = new Dictionary<long, int>(); var before = new int[s.N];
            for (int i = 0; i < s.N; i++) { long m = s.T[i] - Clock.Floor(s.T[i], Clock.Day) * Clock.Day; before[i] = last.TryGetValue(m, out int b) ? b : -1; last[m] = i; double sum = 0; int got = 0; for (int j = before[i]; j >= 0 && got < days; j = before[j]) { sum += x[j]; got++; } if (got == days) o[i] = sum / days; }
            return o;
        }
        public static double[] Weighted(double[] x, int len, Func<int, double> weight) { var w = new double[len]; double all = 0; for (int k = 0; k < len; k++) all += w[k] = weight(k); return Windows(x, len, i => { double s = 0; for (int k = 0; k < len; k++) s += x[i - len + 1 + k] * w[k]; return s / all; }); }
        public static double[] Alma(double[] x, int len, double offset, double sigma) { double m = offset * (len - 1), q = len / sigma; return Weighted(x, len, k => Math.Exp(-(k - m) * (k - m) / (2 * q * q))); }
        public static double[] Hamming(double[] x, int len) => Weighted(x, len, k => len == 1 ? 1 : 0.54 - 0.46 * Math.Cos(2 * Math.PI * k / (len - 1)));
        public static double[] Rci(double[] x, int len) => Windows(x, len, i => { double d2 = 0; for (int k = 0; k < len; k++) { int above = 0, same = 0; for (int j = 0; j < len; j++) { if (x[i - j] > x[i - k]) above++; else if (x[i - j] == x[i - k]) same++; } double d = k - (above + (same - 1) / 2.0); d2 += d * d; } return len > 1 ? 100 * (1 - 6 * d2 / ((double)len * ((double)len * len - 1))) : 0; });
        public static double[] Kama(double[] x, int len, int fast, int slow)
        {
            var o = Blank(x.Length); double f = 2.0 / (fast + 1), s = 2.0 / (slow + 1), prev = NA;
            for (int i = First(x) + len; i < x.Length; i++) { double v = 0; for (int k = i - len + 1; k <= i; k++) v += Math.Abs(x[k] - x[k - 1]); double er = v > 0 ? Math.Abs(x[i] - x[i - len]) / v : 0, a = (er * (f - s) + s) * (er * (f - s) + s); if (!Ok(prev)) prev = x[i]; o[i] = prev = a * x[i] + (1 - a) * prev; }
            return o;
        }
        public static double[] McGinley(double[] x, int len) { var e = Ema(x, len); var o = Blank(x.Length); double p = NA; for (int i = 0; i < x.Length; i++) { if (!Ok(e[i])) continue; if (Ok(p)) { double q = x[i] / p; p += (x[i] - p) / (len * q * q * q * q); } else p = e[i]; o[i] = p; } return o; }
        public static double[] Fisher(Series s, int len)
        {
            var m = Zip(s.H.ToArray(), s.L.ToArray(), (h, l) => (h + l) / 2); var hi = Extreme(m, len, 1); var lo = Extreme(m, len, -1); var o = Blank(s.N); double v = 0, f = 0;
            for (int i = len - 1; i < s.N; i++) { double w = hi[i] - lo[i]; v = 0.66 * ((w != 0 ? (m[i] - lo[i]) / w : 0.5) - 0.5) + 0.67 * v; v = v > 0.99 ? 0.999 : v < -0.99 ? -0.999 : v; o[i] = f = 0.5 * Math.Log((1 + v) / (1 - v)) + 0.5 * f; }
            return o;
        }
        public static double[] Psar(Series s, double start, double step, double most)
        {
            var o = Blank(s.N); if (s.N < 2) return o;
            bool up = s.C[1] > s.C[0]; double ep = up ? s.H[1] : s.L[1], sar = up ? s.L[0] : s.H[0], af = start;
            for (int i = 1; i < s.N; i++)
            {
                sar += af * (ep - sar); bool turned = i == 1;
                if (up ? sar > s.L[i] : sar < s.H[i]) { turned = true; up = !up; sar = up ? Math.Min(s.L[i], ep) : Math.Max(s.H[i], ep); ep = up ? s.H[i] : s.L[i]; af = start; }
                if (!turned && (up ? s.H[i] > ep : s.L[i] < ep)) { ep = up ? s.H[i] : s.L[i]; af = Math.Min(af + step, most); }
                int j = Math.Max(0, i - 2); sar = up ? Math.Min(sar, Math.Min(s.L[i - 1], s.L[j])) : Math.Max(sar, Math.Max(s.H[i - 1], s.H[j])); o[i] = sar;
            }
            return o;
        }
        public static double[] VolStop(Series s, int len, double mult)
        {
            var a = Atr(s, len); var r = Tr(s); var o = Blank(s.N); bool up = true; double hi = 0, lo = 0, stop = 0;
            for (int i = 0; i < s.N; i++)
            {
                double c = s.C[i], w = Ok(a[i]) ? a[i] * mult : r[i]; hi = i > 0 ? Math.Max(hi, c) : c; lo = i > 0 ? Math.Min(lo, c) : c;
                stop = i == 0 ? c : up ? Math.Max(stop, hi - w) : Math.Min(stop, lo + w); bool now = c >= stop;
                if (now != up) { hi = lo = c; stop = now ? c - w : c + w; } up = now; if (Ok(a[i])) o[i] = stop;
            }
            return o;
        }
        static bool IsPivot(double[] x, int p, int left, int right, int sign) { if (p - left < 0 || !Ok(x[p - left])) return false; for (int k = p - left; k < p; k++) if (sign * x[k] > sign * x[p]) return false; for (int k = p + 1; k <= p + right; k++) if (sign * x[k] >= sign * x[p]) return false; return true; }
        public static double[] Swing(double[] x, int left, int right, int sign) { var o = Blank(x.Length); double v = NA; for (int i = 0; i < x.Length; i++) { if (i >= right && IsPivot(x, i - right, left, right, sign)) v = x[i - right]; o[i] = v; } return o; }
        public static double[] TrendLine(double[] x, int left, int right, int sign) { var o = Blank(x.Length); int a = -1, b = -1; for (int i = 0; i < x.Length; i++) { if (i >= right && IsPivot(x, i - right, left, right, sign)) { a = b; b = i - right; } if (a >= 0) o[i] = x[b] + (x[b] - x[a]) / (b - a) * (i - b); } return o; }
        public static double[] Diverge(Series s, double[] x, int left, int right, int sign) { var o = new double[s.N]; int a = -1; for (int i = 0; i < s.N; i++) { int b = i - right; if (b < 0 || !IsPivot(x, b, left, right, sign)) continue; if (a >= 0 && b - a >= 5 && b - a <= 60 && (sign > 0 ? s.H[b] > s.H[a] : s.L[b] < s.L[a]) && sign * x[b] < sign * x[a]) o[i] = 1; a = b; } return o; }
        public static double[] ZigZag(Series s, double dev, int which)
        {
            var o = Blank(s.N); double hi = 0, lo = 0, k = dev / 100; int dir = 0;
            for (int i = 0; i < s.N; i++)
            {
                double h = s.H[i], l = s.L[i];
                if (i == 0) { hi = h; lo = l; }
                else if (dir == 0) { hi = Math.Max(hi, h); lo = Math.Min(lo, l); if (hi >= lo * (1 + k)) dir = h == hi ? 1 : -1; }
                else if (dir > 0) { if (h > hi) hi = h; else if (l <= hi * (1 - k)) { dir = -1; lo = l; } }
                else if (l < lo) lo = l; else if (h >= lo * (1 + k)) { dir = 1; hi = h; }
                if (dir != 0) o[i] = which > 0 ? hi : which < 0 ? lo : dir;
            }
            return o;
        }
        // ---------- Price action, ports of indicators/smart.ts
        public static double[] Gaps(Series s, double least, int which)
        {
            var a = Atr(s, 14); var r = Tr(s); var o = Blank(s.N); double bt = NA, bb = NA, st = NA, sb = NA;
            for (int i = 0; i < s.N; i++)
            {
                double c = s.C[i]; bool up = c > st, down = c < bb, nb = false, ns = false;
                if (down) bt = bb = NA; if (up) st = sb = NA;
                if (i >= 2) { double w = least * (Ok(a[i]) ? a[i] : r[i]); if (s.L[i] - s.H[i - 2] > w) { bt = s.L[i]; bb = s.H[i - 2]; nb = true; } if (s.L[i - 2] - s.H[i] > w) { st = s.L[i - 2]; sb = s.H[i]; ns = true; } }
                o[i] = which switch { 0 => bt, 1 => bb, 2 => st, 3 => sb, 4 => nb ? 1 : 0, 5 => ns ? 1 : 0, 6 => up ? 1 : 0, _ => down ? 1 : 0 };
            }
            return o;
        }
        public static double[] Blocks(Series s, int left, int right, int which)
        {
            bool up = which < 2; var lv = up ? Swing(s.H.ToArray(), left, right, 1) : Swing(s.L.ToArray(), left, right, -1); var o = Blank(s.N); double top = NA, bottom = NA;
            for (int i = 1; i < s.N; i++)
            {
                if (up ? s.C[i] < bottom : s.C[i] > top) top = bottom = NA;
                if (up ? s.C[i] > lv[i] && s.C[i - 1] <= lv[i - 1] : s.C[i] < lv[i] && s.C[i - 1] >= lv[i - 1]) for (int k = i - 1; k >= Math.Max(0, i - 50); k--) if (up ? s.C[k] < s.O[k] : s.C[k] > s.O[k]) { top = s.H[k]; bottom = s.L[k]; break; }
                o[i] = which % 2 == 1 ? bottom : top;
            }
            return o;
        }
        public static double[] ValueWhen(double[] c, double[] x) { var o = new double[x.Length]; double v = NA; for (int i = 0; i < x.Length; i++) { if (c[i] == 1) v = x[i]; o[i] = v; } return o; }
        public static double[] Since(double[] c, double[] x, int sign) { var o = new double[x.Length]; double v = NA; for (int i = 0; i < x.Length; i++) { if (c[i] == 1 && (i == 0 || c[i - 1] != 1)) v = x[i]; else if (Ok(v) && Ok(x[i])) v = sign > 0 ? Math.Max(v, x[i]) : Math.Min(v, x[i]); o[i] = v; } return o; }
        public static double[] FirstSince(double[] start, double[] c) { var o = new double[c.Length]; bool armed = false; for (int i = 0; i < c.Length; i++) { if (start[i] == 1 && (i == 0 || start[i - 1] != 1)) armed = true; if (armed && c[i] == 1) { armed = false; o[i] = 1; } } return o; }
        public static double[] NextLevel(Series s, double[] a, double[] b, int sign) { var o = Blank(s.N); for (int i = 0; i < s.N; i++) { bool p = sign * (a[i] - s.C[i]) > 0, q = sign * (b[i] - s.C[i]) > 0; if (p && q) o[i] = sign > 0 ? Math.Min(a[i], b[i]) : Math.Max(a[i], b[i]); else if (p) o[i] = a[i]; else if (q) o[i] = b[i]; } return o; }
        /// What a person drew counts from its last point on.
        public static double[] Drawn(Series s, double t1, double p1, double t2, double p2, double from) { var o = Blank(s.N); double start = Math.Max(t1, Math.Max(t2, from)), m = t2 == t1 ? 0 : (p2 - p1) / (t2 - t1); for (int i = 0; i < s.N; i++) if (s.T[i] >= start) o[i] = p1 + m * (s.T[i] - t1); return o; }
        public static double[] After(Series s, double from) { var o = new double[s.N]; for (int i = 0; i < s.N; i++) o[i] = s.T[i] >= from ? 1 : 0; return o; }
        public static double[] Avwap(Series s, double from) { var o = Blank(s.N); if (s.N == 0 || s.T[0] > from) return o; double pv = 0, vol = 0; for (int i = 0; i < s.N; i++) { if (s.T[i] < from) continue; double w = s.V[i] > 0 ? s.V[i] : 1e-9; pv += (s.H[i] + s.L[i] + s.C[i]) / 3 * w; vol += w; o[i] = pv / vol; } return o; }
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
                case "iff": return Ind.Iff(A(1), A(2), A(3)); case "cum": return Ind.Cum(A(1)); case "day_sum": return Ind.DaySum(s, A(1)); case "bar_number": return Ind.BarNumber(s.N);
                case "sqrt": return Array.ConvertAll(A(1), Math.Sqrt); case "log": return Array.ConvertAll(A(1), x => x > 0 ? Math.Log(x) : double.NaN); case "exp": return Array.ConvertAll(A(1), Math.Exp); case "atan": return Array.ConvertAll(A(1), Math.Atan);
                case "meandev": return Ind.MeanDev(A(1), N(2)); case "linreg": return Ind.LinReg(A(1), N(2), N(3)); case "correlation": return Ind.Correl(A(1), A(2), N(3)); case "percentrank": return Ind.PercentRank(A(1), N(2)); case "percentile": return Ind.Percentile(A(1), N(2), F(3)); case "updown": return Ind.UpDown(A(1));
                case "high_age": return Ind.Age(A(1), N(2), 1); case "low_age": return Ind.Age(A(1), N(2), -1); case "same_time_avg": return Ind.SameTime(s, A(1), N(2)); case "alma": return Ind.Alma(A(1), N(2), F(3), F(4)); case "hamming": return Ind.Hamming(A(1), N(2));
                case "rci": return Ind.Rci(A(1), N(2)); case "kama": return Ind.Kama(A(1), N(2), N(3), N(4)); case "mcginley": return Ind.McGinley(A(1), N(2)); case "fisher": return Ind.Fisher(s, N(1)); case "psar": return Ind.Psar(s, F(1), F(2), F(3)); case "volatility_stop": return Ind.VolStop(s, N(1), F(2));
                case "swing_high": return Ind.Swing(s.H.ToArray(), N(1), N(2), 1); case "swing_low": return Ind.Swing(s.L.ToArray(), N(1), N(2), -1); case "auto_resistance": return Ind.TrendLine(s.H.ToArray(), N(1), N(2), 1); case "auto_support": return Ind.TrendLine(s.L.ToArray(), N(1), N(2), -1);
                case "bull_divergence": return Ind.Diverge(s, A(1), N(2), N(3), -1); case "bear_divergence": return Ind.Diverge(s, A(1), N(2), N(3), 1); case "zigzag_high": return Ind.ZigZag(s, F(1), 1); case "zigzag_low": return Ind.ZigZag(s, F(1), -1); case "zigzag_dir": return Ind.ZigZag(s, F(1), 0);
                case "bull_fvg_top": return Ind.Gaps(s, F(1), 0); case "bull_fvg_bottom": return Ind.Gaps(s, F(1), 1); case "bear_fvg_top": return Ind.Gaps(s, F(1), 2); case "bear_fvg_bottom": return Ind.Gaps(s, F(1), 3); case "new_bull_fvg": return Ind.Gaps(s, F(1), 4); case "new_bear_fvg": return Ind.Gaps(s, F(1), 5); case "inverse_fvg_up": return Ind.Gaps(s, F(1), 6); case "inverse_fvg_down": return Ind.Gaps(s, F(1), 7);
                case "bull_ob_top": return Ind.Blocks(s, N(1), N(2), 0); case "bull_ob_bottom": return Ind.Blocks(s, N(1), N(2), 1); case "bear_ob_top": return Ind.Blocks(s, N(1), N(2), 2); case "bear_ob_bottom": return Ind.Blocks(s, N(1), N(2), 3);
                case "value_when": return Ind.ValueWhen(A(1), A(2)); case "lowest_since": return Ind.Since(A(1), A(2), -1); case "highest_since": return Ind.Since(A(1), A(2), 1); case "first_since": return Ind.FirstSince(A(1), A(2)); case "next_up": return Ind.NextLevel(s, A(1), A(2), 1); case "next_down": return Ind.NextLevel(s, A(1), A(2), -1);
                case "line": return Ind.Drawn(s, F(1), F(2), F(3), F(4), F(5)); case "level": return Ind.Drawn(s, F(1), F(2), F(1), F(2), 0); case "after": return Ind.After(s, F(1)); case "avwap": return Ind.Avwap(s, F(1));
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
