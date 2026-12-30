/**
 * The fixed part of an exported Expert Advisor. The indicator functions are line-by-line ports of
 * indicators.ts, so the EA sees the same numbers as the app instead of MetaTrader's own variants.
 * NA stands for "no value yet": MQL5 has no safe NaN, and dividing by zero stops an EA.
 * Kept to plain MQL5 that is also plain C++, because the tests compile and run it.
 */
export const LIB = String.raw`
#define NA DBL_MAX
#define DAY_S 86400

struct Series
  {
   long t[];
   double o[];
   double h[];
   double l[];
   double c[];
   double v[];
   int n;
   long sec;
  };

bool Ok(double x) { return x != NA && MathIsValidNumber(x); }
void Blank(double &out[], int n) { ArrayResize(out, n); for(int i = 0; i < n; i++) out[i] = NA; }
int FirstOk(const double &x[], int n) { int i = 0; while(i < n && !Ok(x[i])) i++; return i; }
long FloorDiv(long a, long b) { long q = a / b; if(a % b != 0 && (a < 0) != (b < 0)) q--; return q; }

//--- Time. Everything is worked out in UTC, like the app.
long UtcOf(int year, int month, int day, int hour)
  {
   MqlDateTime d;
   ZeroMemory(d);
   d.year = year; d.mon = month; d.day = day; d.hour = hour;
   return (long)StructToTime(d);
  }
int Weekday(long t) { return (int)((FloorDiv(t, DAY_S) + 4) % 7); }
int YearOf(long t) { MqlDateTime d; TimeToStruct((datetime)t, d); return d.year; }
int SundayOf(int year, int month, int n)
  {
   if(n > 0) return 1 + (7 - Weekday(UtcOf(year, month, 1, 0))) % 7 + (n - 1) * 7;
   int last = (month == 10 || month == 3) ? 31 : 30;
   return last - Weekday(UtcOf(year, month, last, 0));
  }
// Zones: 0 UTC, 1 London, 2 New York, 3 Tokyo. Seconds to add to UTC.
long ZoneOffset(int zone, long t)
  {
   if(zone == 3) return 9 * 3600;
   if(zone == 0) return 0;
   int y = YearOf(t);
   if(zone == 1) return (t >= UtcOf(y, 3, SundayOf(y, 3, -1), 1) && t < UtcOf(y, 10, SundayOf(y, 10, -1), 1)) ? 3600 : 0;
   return (t >= UtcOf(y, 3, SundayOf(y, 3, 2), 7) && t < UtcOf(y, 11, SundayOf(y, 11, 1), 6)) ? -4 * 3600 : -5 * 3600;
  }
int MinuteOfDay(int zone, long t) { long x = t + ZoneOffset(zone, t); return (int)((x - FloorDiv(x, DAY_S) * DAY_S) / 60); }
bool InWindow(int m, int from, int to) { return from <= to ? (m >= from && m < to) : (m >= from || m < to); }
bool InSession(int zone, int from, int to, long t) { int d = Weekday(t + ZoneOffset(zone, t)); return d != 0 && d != 6 && InWindow(MinuteOfDay(zone, t), from, to); }

//--- Indicators
void Sma(const double &x[], int n, int len, double &out[])
  {
   Blank(out, n);
   int s = FirstOk(x, n);
   double sum = 0;
   for(int i = s; i < n; i++)
     {
      sum += x[i];
      if(i - s >= len) sum -= x[i - len];
      if(i - s >= len - 1) out[i] = sum / len;
     }
  }
void Smooth(const double &x[], int n, int len, double alpha, double &out[])
  {
   Blank(out, n);
   int s = FirstOk(x, n);
   double sum = 0, prev = 0;
   for(int i = s; i < n; i++)
     {
      int k = i - s;
      if(k < len - 1) { sum += x[i]; continue; }
      prev = (k == len - 1) ? (sum + x[i]) / len : prev + alpha * (x[i] - prev);
      out[i] = prev;
     }
  }
void Ema(const double &x[], int n, int len, double &out[]) { Smooth(x, n, len, 2.0 / (len + 1), out); }
void Rma(const double &x[], int n, int len, double &out[]) { Smooth(x, n, len, 1.0 / len, out); }
void Wma(const double &x[], int n, int len, double &out[])
  {
   Blank(out, n);
   double den = len * (len + 1) / 2.0;
   for(int i = FirstOk(x, n) + len - 1; i < n; i++)
     {
      double sum = 0;
      for(int k = 0; k < len; k++) sum += x[i - k] * (len - k);
      out[i] = sum / den;
     }
  }
void Stdev(const double &x[], int n, int len, double &out[])
  {
   double m[];
   Sma(x, n, len, m);
   Blank(out, n);
   for(int i = FirstOk(m, n); i < n; i++)
     {
      double s = 0;
      for(int k = i - len + 1; k <= i; k++) s += (x[k] - m[i]) * (x[k] - m[i]);
      out[i] = MathSqrt(s / len);
     }
  }
void Rsi(const double &x[], int n, int len, double &out[])
  {
   double up[], dn[], u[], d[];
   Blank(up, n);
   Blank(dn, n);
   for(int i = 1; i < n; i++)
      if(Ok(x[i]) && Ok(x[i - 1])) { double q = x[i] - x[i - 1]; up[i] = q > 0 ? q : 0; dn[i] = q < 0 ? -q : 0; }
   Rma(up, n, len, u);
   Rma(dn, n, len, d);
   Blank(out, n);
   for(int i = 0; i < n; i++)
      if(Ok(u[i])) out[i] = d[i] == 0 ? (u[i] == 0 ? 50 : 100) : 100 - 100 / (1 + u[i] / d[i]);
  }
void TrueRange(const Series &s, double &out[])
  {
   ArrayResize(out, s.n);
   for(int i = 0; i < s.n; i++) out[i] = i == 0 ? s.h[0] - s.l[0] : MathMax(s.h[i], s.c[i - 1]) - MathMin(s.l[i], s.c[i - 1]);
  }
void Atr(const Series &s, int len, double &out[]) { double r[]; TrueRange(s, r); Rma(r, s.n, len, out); }
void Extreme(const double &x[], int n, int len, int sign, double &out[])
  {
   Blank(out, n);
   int q[];
   ArrayResize(q, n);
   int head = 0, tail = 0, s = FirstOk(x, n);
   for(int i = s; i < n; i++)
     {
      while(tail > head && sign * x[q[tail - 1]] <= sign * x[i]) tail--;
      q[tail] = i;
      tail++;
      if(q[head] <= i - len) head++;
      if(i - s >= len - 1) out[i] = x[q[head]];
     }
  }
void Highest(const double &x[], int n, int len, double &out[]) { Extreme(x, n, len, 1, out); }
void Lowest(const double &x[], int n, int len, double &out[]) { Extreme(x, n, len, -1, out); }
void Change(const double &x[], int n, int len, double &out[]) { Blank(out, n); for(int i = len; i < n; i++) if(Ok(x[i]) && Ok(x[i - len])) out[i] = x[i] - x[i - len]; }
void Roc(const double &x[], int n, int len, double &out[]) { Blank(out, n); for(int i = len; i < n; i++) if(Ok(x[i]) && Ok(x[i - len]) && x[i - len] != 0) out[i] = (x[i] / x[i - len] - 1) * 100; }
void MacdLine(const double &x[], int n, int fast, int slow, double &out[])
  {
   double a[], b[];
   Ema(x, n, fast, a);
   Ema(x, n, slow, b);
   Blank(out, n);
   for(int i = 0; i < n; i++) if(Ok(a[i]) && Ok(b[i])) out[i] = a[i] - b[i];
  }
void MacdSignal(const double &x[], int n, int fast, int slow, int signal, double &out[]) { double m[]; MacdLine(x, n, fast, slow, m); Ema(m, n, signal, out); }
void MacdHist(const double &x[], int n, int fast, int slow, int signal, double &out[])
  {
   double m[], g[];
   MacdLine(x, n, fast, slow, m);
   Ema(m, n, signal, g);
   Blank(out, n);
   for(int i = 0; i < n; i++) if(Ok(m[i]) && Ok(g[i])) out[i] = m[i] - g[i];
  }
void Band(const double &x[], int n, int len, double mult, double &out[])
  {
   double m[], d[];
   Sma(x, n, len, m);
   Stdev(x, n, len, d);
   Blank(out, n);
   for(int i = 0; i < n; i++) if(Ok(m[i]) && Ok(d[i])) out[i] = m[i] + mult * d[i];
  }
void StochK(const Series &s, int len, int smoothing, double &out[])
  {
   double hh[], ll[], raw[];
   Highest(s.h, s.n, len, hh);
   Lowest(s.l, s.n, len, ll);
   Blank(raw, s.n);
   for(int i = 0; i < s.n; i++) if(Ok(hh[i]) && Ok(ll[i])) raw[i] = hh[i] == ll[i] ? 50 : (s.c[i] - ll[i]) / (hh[i] - ll[i]) * 100;
   Sma(raw, s.n, smoothing, out);
  }
void StochD(const Series &s, int len, int smoothing, int slow, double &out[]) { double k[]; StochK(s, len, smoothing, k); Sma(k, s.n, slow, out); }
// which: 0 ADX, 1 +DI, 2 -DI
void Dmi(const Series &s, int len, int which, double &out[])
  {
   int n = s.n;
   double r[], p[], m[], a[], ps[], ms[], res[], dx[];
   TrueRange(s, r);
   if(n > 0) r[0] = NA;
   Blank(p, n);
   Blank(m, n);
   for(int i = 1; i < n; i++)
     {
      double up = s.h[i] - s.h[i - 1], dn = s.l[i - 1] - s.l[i];
      p[i] = (up > dn && up > 0) ? up : 0;
      m[i] = (dn > up && dn > 0) ? dn : 0;
     }
   Rma(r, n, len, a);
   Rma(p, n, len, ps);
   Rma(m, n, len, ms);
   Blank(res, n);
   Blank(dx, n);
   for(int i = 0; i < n; i++)
     {
      if(!Ok(a[i]) || !Ok(ps[i]) || !Ok(ms[i])) continue;
      double u = a[i] == 0 ? 0 : 100 * ps[i] / a[i], d = a[i] == 0 ? 0 : 100 * ms[i] / a[i], t = u + d;
      dx[i] = t == 0 ? 0 : 100 * MathAbs(u - d) / t;
      res[i] = which == 1 ? u : d;
     }
   if(which == 0) Rma(dx, n, len, out); else { Blank(out, n); for(int i = 0; i < n; i++) out[i] = res[i]; }
  }
void Supertrend(const Series &s, double mult, int len, bool direction, double &out[])
  {
   double a[];
   Atr(s, len, a);
   Blank(out, s.n);
   double up = NA, lo = NA;
   int d = 1;
   for(int i = 0; i < s.n; i++)
     {
      if(!Ok(a[i])) continue;
      double mid = (s.h[i] + s.l[i]) / 2, bu = mid + mult * a[i], bl = mid - mult * a[i], pc = i > 0 ? s.c[i - 1] : s.c[i];
      double nu = (!Ok(up) || bu < up || pc > up) ? bu : up, nl = (!Ok(lo) || bl > lo || pc < lo) ? bl : lo;
      if(Ok(up)) d = d == 1 ? (s.c[i] < nl ? -1 : 1) : (s.c[i] > nu ? 1 : -1);
      up = nu;
      lo = nl;
      out[i] = direction ? (double)d : (d == 1 ? lo : up);
     }
  }
void Vwap(const Series &s, double &out[])
  {
   Blank(out, s.n);
   long day = -1;
   double pv = 0, vol = 0;
   for(int i = 0; i < s.n; i++)
     {
      long d = FloorDiv(s.t[i], DAY_S);
      if(d != day) { day = d; pv = 0; vol = 0; }
      double w = s.v[i] > 0 ? s.v[i] : 0.000000001;
      pv += (s.h[i] + s.l[i] + s.c[i]) / 3 * w;
      vol += w;
      out[i] = pv / vol;
     }
  }
// which: 0 previous high, 1 previous low, 2 previous close, 3 today's open
void DayLevel(const Series &s, int which, double &out[])
  {
   Blank(out, s.n);
   long day = -1;
   double h = NA, l = NA, ph = NA, pl = NA, pc = NA, o = NA;
   for(int i = 0; i < s.n; i++)
     {
      long d = FloorDiv(s.t[i], DAY_S);
      if(d != day)
        {
         if(day != -1) { ph = h; pl = l; pc = s.c[i - 1]; }
         day = d; h = s.h[i]; l = s.l[i]; o = s.o[i];
        }
      else { h = MathMax(h, s.h[i]); l = MathMin(l, s.l[i]); }
      out[i] = which == 0 ? ph : which == 1 ? pl : which == 2 ? pc : o;
     }
  }
void WindowRange(const Series &s, int from, int to, int zone, bool high, double &out[])
  {
   Blank(out, s.n);
   double h = 0, l = 0, dh = NA, dl = NA;
   bool building = false;
   for(int i = 0; i < s.n; i++)
     {
      if(InWindow(MinuteOfDay(zone, s.t[i]), from, to))
        {
         if(!building) { building = true; h = s.h[i]; l = s.l[i]; }
         h = MathMax(h, s.h[i]);
         l = MathMin(l, s.l[i]);
         dh = NA;
         dl = NA;
         if(!InWindow(MinuteOfDay(zone, s.t[i] + s.sec), from, to)) { dh = h; dl = l; building = false; }
        }
      else if(building) { dh = h; dl = l; building = false; }
      out[i] = high ? dh : dl;
     }
  }
void Abs(const double &x[], int n, double &out[]) { Blank(out, n); for(int i = 0; i < n; i++) if(Ok(x[i])) out[i] = MathAbs(x[i]); }
void Pick(const double &a[], const double &b[], int n, bool larger, double &out[]) { Blank(out, n); for(int i = 0; i < n; i++) if(Ok(a[i]) && Ok(b[i])) out[i] = larger ? MathMax(a[i], b[i]) : MathMin(a[i], b[i]); }
void Streak(const double &x[], int n, int len, int sign, double &out[])
  {
   ArrayResize(out, n);
   int run = 0;
   for(int i = 0; i < n; i++) { run = (i > 0 && Ok(x[i]) && Ok(x[i - 1]) && sign * (x[i] - x[i - 1]) > 0) ? run + 1 : 0; out[i] = run >= len ? 1 : 0; }
  }
void Within(const double &x[], int n, int len, double &out[])
  {
   ArrayResize(out, n);
   int last = -1000000000;
   for(int i = 0; i < n; i++) { if(x[i] == 1) last = i; out[i] = i - last < len ? 1 : 0; }
  }
void Const(double v, int n, double &out[]) { ArrayResize(out, n); for(int i = 0; i < n; i++) out[i] = v; }
void Prev(const double &x[], int n, int back, double &out[]) { Blank(out, n); for(int i = back; i < n; i++) out[i] = x[i - back]; }
void Neg(const double &x[], int n, double &out[]) { Blank(out, n); for(int i = 0; i < n; i++) if(Ok(x[i])) out[i] = -x[i]; }
void Not(const double &x[], int n, double &out[]) { ArrayResize(out, n); for(int i = 0; i < n; i++) out[i] = x[i] == 1 ? 0 : 1; }
void Mean(const Series &s, bool close, double &out[]) { ArrayResize(out, s.n); for(int i = 0; i < s.n; i++) out[i] = close ? (s.h[i] + s.l[i] + s.c[i]) / 3 : (s.h[i] + s.l[i]) / 2; }
//--- More building blocks
void Iff(const double &c[], const double &a[], const double &b[], int n, double &out[]) { ArrayResize(out, n); for(int i = 0; i < n; i++) out[i] = c[i] == 1 ? a[i] : b[i]; }
void Cum(const double &x[], int n, double &out[]) { Blank(out, n); double sum = 0; for(int i = FirstOk(x, n); i < n; i++) { if(Ok(x[i])) sum += x[i]; out[i] = sum; } }
void DaySum(const Series &s, const double &x[], double &out[])
  {
   ArrayResize(out, s.n);
   long day = -1;
   double sum = 0;
   for(int i = 0; i < s.n; i++) { long d = FloorDiv(s.t[i], DAY_S); if(d != day) { day = d; sum = 0; } if(Ok(x[i])) sum += x[i]; out[i] = sum; }
  }
// which: 0 square root, 1 logarithm, 2 exponential, 3 arc tangent
void Curve(const double &x[], int n, int which, double &out[])
  {
   Blank(out, n);
   for(int i = 0; i < n; i++)
     {
      if(!Ok(x[i])) continue;
      if(which == 0 && x[i] >= 0) out[i] = MathSqrt(x[i]);
      if(which == 1 && x[i] > 0) out[i] = MathLog(x[i]);
      if(which == 2) out[i] = MathExp(x[i]);
      if(which == 3) out[i] = MathArctan(x[i]);
     }
  }
void BarNumber(int n, double &out[]) { ArrayResize(out, n); for(int i = 0; i < n; i++) out[i] = i; }
void MeanDev(const double &x[], int n, int len, double &out[])
  {
   Blank(out, n);
   for(int i = FirstOk(x, n) + len - 1; i < n; i++)
     {
      double m = 0, d = 0;
      for(int k = i - len + 1; k <= i; k++) m += x[k];
      m /= len;
      for(int k = i - len + 1; k <= i; k++) d += MathAbs(x[k] - m);
      out[i] = d / len;
     }
  }
void LinReg(const double &x[], int n, int len, int back, double &out[])
  {
   Blank(out, n);
   double mx = (len - 1) / 2.0, sxx = (double)len * ((double)len * len - 1) / 12.0;
   for(int i = FirstOk(x, n) + len - 1; i < n; i++)
     {
      double my = 0, sxy = 0;
      for(int k = 0; k < len; k++) my += x[i - len + 1 + k];
      my /= len;
      for(int k = 0; k < len; k++) sxy += (k - mx) * (x[i - len + 1 + k] - my);
      out[i] = my + (sxx > 0 ? sxy / sxx : 0.0) * (len - 1 - back - mx);
     }
  }
void Correl(const double &x[], const double &y[], int n, int len, double &out[])
  {
   Blank(out, n);
   for(int i = MathMax(FirstOk(x, n), FirstOk(y, n)) + len - 1; i < n; i++)
     {
      double mx = 0, my = 0, a = 0, b = 0, c = 0;
      for(int k = i - len + 1; k <= i; k++) { mx += x[k]; my += y[k]; }
      mx /= len;
      my /= len;
      for(int k = i - len + 1; k <= i; k++) { double p = x[k] - mx, q = y[k] - my; a += p * q; b += p * p; c += q * q; }
      if(b > 0 && c > 0) out[i] = a / MathSqrt(b * c);
     }
  }
void PercentRank(const double &x[], int n, int len, double &out[])
  {
   Blank(out, n);
   for(int i = FirstOk(x, n) + len; i < n; i++) { int c = 0; for(int k = 1; k <= len; k++) if(x[i - k] <= x[i]) c++; out[i] = (double)c / len * 100; }
  }
void Percentile(const double &x[], int n, int len, double pct, double &out[])
  {
   Blank(out, n);
   int want = (int)MathMin(len, MathMax(1, (int)MathCeil(pct / 100 * len)));
   for(int i = FirstOk(x, n) + len - 1; i < n; i++)
      for(int k = i - len + 1; k <= i; k++)
        {
         int less = 0, same = 0;
         for(int j = i - len + 1; j <= i; j++) { if(x[j] < x[k]) less++; else if(x[j] == x[k]) same++; }
         if(less < want && want <= less + same) { out[i] = x[k]; break; }
        }
  }
void UpDown(const double &x[], int n, double &out[])
  {
   Blank(out, n);
   int r = 0, s = FirstOk(x, n);
   for(int i = s; i < n; i++)
     {
      if(i == s || x[i] == x[i - 1]) r = 0;
      else if(x[i] > x[i - 1]) r = r <= 0 ? 1 : r + 1;
      else r = r >= 0 ? -1 : r - 1;
      out[i] = r;
     }
  }
void Age(const double &x[], int n, int len, int sign, double &out[])
  {
   double e[];
   Extreme(x, n, len, sign, e);
   Blank(out, n);
   for(int i = 0; i < n; i++) { if(!Ok(e[i])) continue; int k = 0; while(x[i - k] != e[i]) k++; out[i] = k; }
  }
void SameTime(const Series &s, const double &x[], int days, double &out[])
  {
   int last[], before[];
   ArrayResize(last, 1440);
   ArrayResize(before, s.n);
   for(int k = 0; k < 1440; k++) last[k] = -1;
   Blank(out, s.n);
   for(int i = 0; i < s.n; i++)
     {
      int m = (int)((s.t[i] - FloorDiv(s.t[i], DAY_S) * DAY_S) / 60), got = 0;
      double sum = 0;
      before[i] = last[m];
      last[m] = i;
      for(int j = before[i]; j >= 0 && got < days; j = before[j]) { sum += x[j]; got++; }
      if(got == days) out[i] = sum / days;
     }
  }
// kind: 0 Arnaud Legoux, 1 Hamming
void Weighted(const double &x[], int n, int len, int kind, double offset, double sigma, double &out[])
  {
   Blank(out, n);
   double w[];
   ArrayResize(w, len);
   double all = 0, m = offset * (len - 1), q = len / sigma;
   for(int k = 0; k < len; k++) { w[k] = kind == 0 ? MathExp(-(k - m) * (k - m) / (2 * q * q)) : (len == 1 ? 1.0 : 0.54 - 0.46 * MathCos(2 * 3.14159265358979323846 * k / (len - 1))); all += w[k]; }
   for(int i = FirstOk(x, n) + len - 1; i < n; i++) { double s = 0; for(int k = 0; k < len; k++) s += x[i - len + 1 + k] * w[k]; out[i] = s / all; }
  }
void Rci(const double &x[], int n, int len, double &out[])
  {
   Blank(out, n);
   for(int i = FirstOk(x, n) + len - 1; i < n; i++)
     {
      double d2 = 0;
      for(int k = 0; k < len; k++)
        {
         int above = 0, same = 0;
         for(int j = 0; j < len; j++) { if(x[i - j] > x[i - k]) above++; else if(x[i - j] == x[i - k]) same++; }
         double d = k - (above + (same - 1) / 2.0);
         d2 += d * d;
        }
      out[i] = len > 1 ? 100 * (1 - 6 * d2 / ((double)len * ((double)len * len - 1))) : 0.0;
     }
  }
void Kama(const double &x[], int n, int len, int fast, int slow, double &out[])
  {
   Blank(out, n);
   double f = 2.0 / (fast + 1), s = 2.0 / (slow + 1), prev = NA;
   for(int i = FirstOk(x, n) + len; i < n; i++)
     {
      double v = 0;
      for(int k = i - len + 1; k <= i; k++) v += MathAbs(x[k] - x[k - 1]);
      double er = v > 0 ? MathAbs(x[i] - x[i - len]) / v : 0.0, a = (er * (f - s) + s) * (er * (f - s) + s);
      if(!Ok(prev)) prev = x[i];
      prev = a * x[i] + (1 - a) * prev;
      out[i] = prev;
     }
  }
void McGinley(const double &x[], int n, int len, double &out[])
  {
   double e[];
   double p = NA;
   Ema(x, n, len, e);
   Blank(out, n);
   for(int i = 0; i < n; i++) { if(!Ok(e[i])) continue; if(Ok(p)) { double q = x[i] / p; p = p + (x[i] - p) / (len * q * q * q * q); } else p = e[i]; out[i] = p; }
  }
void Fisher(const Series &s, int len, double &out[])
  {
   double m[], hi[], lo[];
   double v = 0, f = 0;
   Mean(s, false, m);
   Highest(m, s.n, len, hi);
   Lowest(m, s.n, len, lo);
   Blank(out, s.n);
   for(int i = len - 1; i < s.n; i++)
     {
      double w = hi[i] - lo[i];
      v = 0.66 * ((w != 0 ? (m[i] - lo[i]) / w : 0.5) - 0.5) + 0.67 * v;
      v = v > 0.99 ? 0.999 : v < -0.99 ? -0.999 : v;
      f = 0.5 * MathLog((1 + v) / (1 - v)) + 0.5 * f;
      out[i] = f;
     }
  }
void Psar(const Series &s, double start, double step, double most, double &out[])
  {
   Blank(out, s.n);
   if(s.n < 2) return;
   bool up = s.c[1] > s.c[0];
   double ep = up ? s.h[1] : s.l[1], sar = up ? s.l[0] : s.h[0], af = start;
   for(int i = 1; i < s.n; i++)
     {
      sar += af * (ep - sar);
      bool turned = i == 1;
      if(up ? sar > s.l[i] : sar < s.h[i]) { turned = true; up = !up; sar = up ? MathMin(s.l[i], ep) : MathMax(s.h[i], ep); ep = up ? s.h[i] : s.l[i]; af = start; }
      if(!turned && (up ? s.h[i] > ep : s.l[i] < ep)) { ep = up ? s.h[i] : s.l[i]; af = MathMin(af + step, most); }
      int j = MathMax(0, i - 2);
      sar = up ? MathMin(sar, MathMin(s.l[i - 1], s.l[j])) : MathMax(sar, MathMax(s.h[i - 1], s.h[j]));
      out[i] = sar;
     }
  }
void VolStop(const Series &s, int len, double mult, double &out[])
  {
   double a[], r[];
   Atr(s, len, a);
   TrueRange(s, r);
   Blank(out, s.n);
   bool up = true;
   double hi = 0, lo = 0, stop = 0;
   for(int i = 0; i < s.n; i++)
     {
      double c = s.c[i], w = Ok(a[i]) ? a[i] * mult : r[i];
      hi = i > 0 ? MathMax(hi, c) : c;
      lo = i > 0 ? MathMin(lo, c) : c;
      stop = i == 0 ? c : up ? MathMax(stop, hi - w) : MathMin(stop, lo + w);
      bool now = c >= stop;
      if(now != up) { hi = c; lo = c; stop = now ? c - w : c + w; }
      up = now;
      if(Ok(a[i])) out[i] = stop;
     }
  }
bool IsPivot(const double &x[], int p, int left, int right, int sign)
  {
   if(p - left < 0 || !Ok(x[p - left])) return false;
   for(int k = p - left; k < p; k++) if(sign * x[k] > sign * x[p]) return false;
   for(int k = p + 1; k <= p + right; k++) if(sign * x[k] >= sign * x[p]) return false;
   return true;
  }
void Swing(const double &x[], int n, int left, int right, int sign, double &out[]) { Blank(out, n); double v = NA; for(int i = 0; i < n; i++) { if(i >= right && IsPivot(x, i - right, left, right, sign)) v = x[i - right]; out[i] = v; } }
void TrendLine(const double &x[], int n, int left, int right, int sign, double &out[])
  {
   Blank(out, n);
   int a = -1, b = -1;
   for(int i = 0; i < n; i++) { if(i >= right && IsPivot(x, i - right, left, right, sign)) { a = b; b = i - right; } if(a >= 0) out[i] = x[b] + (x[b] - x[a]) / (b - a) * (i - b); }
  }
void Diverge(const Series &s, const double &x[], int left, int right, int sign, double &out[])
  {
   ArrayResize(out, s.n);
   int a = -1;
   for(int i = 0; i < s.n; i++)
     {
      out[i] = 0;
      int b = i - right;
      if(b < 0 || !IsPivot(x, b, left, right, sign)) continue;
      if(a >= 0 && b - a >= 5 && b - a <= 60 && (sign > 0 ? s.h[b] > s.h[a] : s.l[b] < s.l[a]) && sign * x[b] < sign * x[a]) out[i] = 1;
      a = b;
     }
  }
void ZigZag(const Series &s, double dev, int which, double &out[])
  {
   Blank(out, s.n);
   double hi = 0, lo = 0, k = dev / 100;
   int dir = 0;
   for(int i = 0; i < s.n; i++)
     {
      double h = s.h[i], l = s.l[i];
      if(i == 0) { hi = h; lo = l; }
      else if(dir == 0) { hi = MathMax(hi, h); lo = MathMin(lo, l); if(hi >= lo * (1 + k)) dir = h == hi ? 1 : -1; }
      else if(dir > 0) { if(h > hi) hi = h; else if(l <= hi * (1 - k)) { dir = -1; lo = l; } }
      else if(l < lo) lo = l;
      else if(h >= lo * (1 + k)) { dir = 1; hi = h; }
      if(dir != 0) out[i] = which > 0 ? hi : which < 0 ? lo : (double)dir;
     }
  }
// which: 0/1 bullish gap top and bottom, 2/3 bearish, 4/5 a new one now, 6/7 an inverse gap now
void Gaps(const Series &s, double least, int which, double &out[])
  {
   double a[], r[];
   Atr(s, 14, a);
   TrueRange(s, r);
   Blank(out, s.n);
   double bt = NA, bb = NA, st = NA, sb = NA;
   for(int i = 0; i < s.n; i++)
     {
      double c = s.c[i];
      bool up = Ok(st) && c > st, down = Ok(bb) && c < bb, nb = false, ns = false;
      if(down) { bt = NA; bb = NA; }
      if(up) { st = NA; sb = NA; }
      if(i >= 2)
        {
         double w = least * (Ok(a[i]) ? a[i] : r[i]);
         if(s.l[i] - s.h[i - 2] > w) { bt = s.l[i]; bb = s.h[i - 2]; nb = true; }
         if(s.l[i - 2] - s.h[i] > w) { st = s.l[i - 2]; sb = s.h[i]; ns = true; }
        }
      bool e = which == 4 ? nb : which == 5 ? ns : which == 6 ? up : down;
      out[i] = which == 0 ? bt : which == 1 ? bb : which == 2 ? st : which == 3 ? sb : (e ? 1.0 : 0.0);
     }
  }
void Blocks(const Series &s, int left, int right, int which, double &out[])
  {
   double lv[];
   double top = NA, bottom = NA;
   bool up = which < 2;
   if(up) Swing(s.h, s.n, left, right, 1, lv); else Swing(s.l, s.n, left, right, -1, lv);
   Blank(out, s.n);
   for(int i = 1; i < s.n; i++)
     {
      if(Ok(top) && (up ? s.c[i] < bottom : s.c[i] > top)) { top = NA; bottom = NA; }
      if(Ok(lv[i]) && Ok(lv[i - 1]) && (up ? s.c[i] > lv[i] && s.c[i - 1] <= lv[i - 1] : s.c[i] < lv[i] && s.c[i - 1] >= lv[i - 1]))
         for(int k = i - 1; k >= MathMax(0, i - 50); k--)
            if(up ? s.c[k] < s.o[k] : s.c[k] > s.o[k]) { top = s.h[k]; bottom = s.l[k]; break; }
      out[i] = which % 2 == 1 ? bottom : top;
     }
  }
void ValueWhen(const double &c[], const double &x[], int n, double &out[]) { Blank(out, n); double v = NA; for(int i = 0; i < n; i++) { if(c[i] == 1) v = x[i]; out[i] = v; } }
void Since(const double &c[], const double &x[], int n, int sign, double &out[])
  {
   Blank(out, n);
   double v = NA;
   for(int i = 0; i < n; i++)
     {
      if(c[i] == 1 && (i == 0 || c[i - 1] != 1)) v = x[i];
      else if(Ok(v) && Ok(x[i])) v = sign > 0 ? MathMax(v, x[i]) : MathMin(v, x[i]);
      out[i] = v;
     }
  }
void FirstSince(const double &start[], const double &c[], int n, double &out[])
  {
   ArrayResize(out, n);
   bool armed = false;
   for(int i = 0; i < n; i++)
     {
      if(start[i] == 1 && (i == 0 || start[i - 1] != 1)) armed = true;
      out[i] = armed && c[i] == 1 ? 1 : 0;
      if(out[i] == 1) armed = false;
     }
  }
void NextLevel(const Series &s, const double &a[], const double &b[], int sign, double &out[])
  {
   Blank(out, s.n);
   for(int i = 0; i < s.n; i++)
     {
      bool p = Ok(a[i]) && sign * (a[i] - s.c[i]) > 0, q = Ok(b[i]) && sign * (b[i] - s.c[i]) > 0;
      if(p && q) out[i] = sign > 0 ? MathMin(a[i], b[i]) : MathMax(a[i], b[i]);
      else if(p) out[i] = a[i];
      else if(q) out[i] = b[i];
     }
  }
//--- Drawings. Each one counts from its last point on.
void Drawn(const Series &s, long t1, double p1, long t2, double p2, long from, double &out[])
  {
   Blank(out, s.n);
   long start = MathMax(t1, MathMax(t2, from));
   double m = t2 == t1 ? 0.0 : (p2 - p1) / (double)(t2 - t1);
   for(int i = 0; i < s.n; i++) if(s.t[i] >= start) out[i] = p1 + m * (double)(s.t[i] - t1);
  }
void After(const Series &s, long from, double &out[]) { ArrayResize(out, s.n); for(int i = 0; i < s.n; i++) out[i] = s.t[i] >= from ? 1 : 0; }
void AnchoredVwap(const Series &s, long from, double &out[])
  {
   Blank(out, s.n);
   if(s.n == 0 || s.t[0] > from) return;
   double pv = 0, vol = 0;
   for(int i = 0; i < s.n; i++) { if(s.t[i] < from) continue; double w = s.v[i] > 0 ? s.v[i] : 0.000000001; pv += (s.h[i] + s.l[i] + s.c[i]) / 3 * w; vol += w; out[i] = pv / vol; }
  }

// Two-sided operators. A comparison with a missing value is false.
#define OP_ADD 1
#define OP_SUB 2
#define OP_MUL 3
#define OP_DIV 4
#define OP_GT 5
#define OP_LT 6
#define OP_GE 7
#define OP_LE 8
#define OP_EQ 9
#define OP_NE 10
#define OP_AND 11
#define OP_OR 12
#define OP_UP 13
#define OP_DOWN 14
void Bin(int op, const double &a[], const double &b[], int n, double &out[])
  {
   ArrayResize(out, n);
   for(int i = 0; i < n; i++)
     {
      double x = a[i], y = b[i];
      bool ok = Ok(x) && Ok(y);
      if(op <= OP_DIV)
        {
         out[i] = NA;
         if(!ok) continue;
         if(op == OP_ADD) out[i] = x + y;
         else if(op == OP_SUB) out[i] = x - y;
         else if(op == OP_MUL) out[i] = x * y;
         else if(y != 0) out[i] = x / y;
         continue;
        }
      bool r = false;
      if(op == OP_AND) r = x == 1 && y == 1;
      else if(op == OP_OR) r = x == 1 || y == 1;
      else if(!ok) r = false;
      else if(op == OP_GT) r = x > y;
      else if(op == OP_LT) r = x < y;
      else if(op == OP_GE) r = x >= y;
      else if(op == OP_LE) r = x <= y;
      else if(op == OP_EQ) r = x == y;
      else if(op == OP_NE) r = x != y;
      else if(i > 0 && Ok(a[i - 1]) && Ok(b[i - 1])) r = op == OP_UP ? (x > y && a[i - 1] <= b[i - 1]) : (x < y && a[i - 1] >= b[i - 1]);
      out[i] = r ? 1 : 0;
     }
  }

//--- Higher timeframes, built from the base bars so an unfinished bar is never read.
void AddBar(Series &s, long t, double o, double h, double l, double c, double v)
  {
   int n = s.n + 1;
   ArrayResize(s.t, n, 4096); ArrayResize(s.o, n, 4096); ArrayResize(s.h, n, 4096); ArrayResize(s.l, n, 4096); ArrayResize(s.c, n, 4096); ArrayResize(s.v, n, 4096);
   s.t[n - 1] = t; s.o[n - 1] = o; s.h[n - 1] = h; s.l[n - 1] = l; s.c[n - 1] = c; s.v[n - 1] = v;
   s.n = n;
  }
void Resample(const Series &s, long sec, Series &out, int &index[])
  {
   out.n = 0;
   out.sec = sec;
   ArrayResize(index, s.n);
   long anchor = sec % 604800 == 0 ? 4 * DAY_S : 0, cur = -1;
   for(int i = 0; i < s.n; i++)
     {
      long b = FloorDiv(s.t[i] - anchor, sec);
      if(b != cur) { cur = b; AddBar(out, b * sec + anchor, s.o[i], s.h[i], s.l[i], s.c[i], s.v[i]); }
      else { int k = out.n - 1; out.h[k] = MathMax(out.h[k], s.h[i]); out.l[k] = MathMin(out.l[k], s.l[i]); out.c[k] = s.c[i]; out.v[k] += s.v[i]; }
      index[i] = out.t[out.n - 1] + sec <= s.t[i] + s.sec ? out.n - 1 : out.n - 2;
     }
  }
void Pull(const double &x[], const int &index[], int n, double &out[]) { ArrayResize(out, n); for(int i = 0; i < n; i++) out[i] = index[i] < 0 ? NA : x[index[i]]; }
`;

/** Orders, state and the event loop. Names in capitals such as STOP_ATR are filled in by the exporter. */
export const TRADER = String.raw`
//--- State that must survive a restart lives in the terminal's global variables.
CTrade trade;
string g_prefix;
bool g_clockBad = false;
long g_warned = 0;
double Get(string k, double fallback) { string n = g_prefix + k; return GlobalVariableCheck(n) ? GlobalVariableGet(n) : fallback; }
void Put(string k, double v) { GlobalVariableSet(g_prefix + k, v); }

long ServerOffset(long serverTime)
  {
   if(BrokerClock == CLOCK_FIXED) return (long)(FixedOffsetHours * 3600);
   // Both switching clocks are two hours ahead in winter and three in summer. They differ in the weeks between the US and European changes.
   long utc = serverTime - 2 * 3600;
   if(BrokerClock == CLOCK_EUROPE) return ZoneOffset(1, utc) + 2 * 3600;
   return ZoneOffset(2, utc) + 7 * 3600;
  }
long ToUtc(long serverTime) { return serverTime - ServerOffset(serverTime); }

double Tidy(double price)
  {
   double tick = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   return NormalizeDouble(tick > 0 ? MathRound(price / tick) * tick : price, _Digits);
  }
double TidyLots(double lots)
  {
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP), most = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   if(step <= 0) return 0;
   lots = MathFloor(MathMin(lots, most) / step + 0.000001) * step;
   return lots >= SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN) - 0.0000001 ? NormalizeDouble(lots, 8) : 0;
  }
bool Hedging() { return AccountInfoInteger(ACCOUNT_MARGIN_MODE) == ACCOUNT_MARGIN_MODE_RETAIL_HEDGING; }
bool Done(string what)
  {
   uint code = trade.ResultRetcode();
   if(code == TRADE_RETCODE_DONE || code == TRADE_RETCODE_DONE_PARTIAL || code == TRADE_RETCODE_PLACED || code == TRADE_RETCODE_NO_CHANGES) return true;
   Print(what, " was refused: ", trade.ResultRetcodeDescription());
   return false;
  }

//--- Our trade: one position, or several on a hedging account after adding to it.
int g_side = 0;
double g_lots = 0, g_avg = 0, g_sl = 0, g_tp = 0;
ulong g_tickets[];
bool g_foreign = false;
void ReadPosition()
  {
   g_side = 0; g_lots = 0; g_avg = 0; g_sl = 0; g_tp = 0; g_foreign = false;
   ArrayResize(g_tickets, 0);
   double sum = 0;
   for(int i = 0; i < PositionsTotal(); i++)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if(PositionGetInteger(POSITION_MAGIC) != MagicNumber) { g_foreign = true; continue; }
      double lots = PositionGetDouble(POSITION_VOLUME);
      g_side = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
      g_lots += lots;
      sum += lots * PositionGetDouble(POSITION_PRICE_OPEN);
      g_sl = PositionGetDouble(POSITION_SL);
      g_tp = PositionGetDouble(POSITION_TP);
      int k = ArraySize(g_tickets);
      ArrayResize(g_tickets, k + 1);
      g_tickets[k] = ticket;
     }
   if(g_lots > 0) g_avg = sum / g_lots;
  }
void CloseAll(string why)
  {
   for(int i = ArraySize(g_tickets) - 1; i >= 0; i--) { trade.PositionClose(g_tickets[i]); if(Done("Closing")) Print("Closed: ", why); }
   ReadPosition();
  }
void MoveStop(double stop)
  {
   for(int i = 0; i < ArraySize(g_tickets); i++) { trade.PositionModify(g_tickets[i], Tidy(stop), g_tp); Done("Moving the stop"); }
   ReadPosition();
  }
bool Reduce(double lots)
  {
   if(!Hedging())
     {
      double stop = g_sl, target = g_tp;
      if(g_side > 0) trade.Sell(lots, _Symbol, 0, 0, 0, "take"); else trade.Buy(lots, _Symbol, 0, 0, 0, "take");
      bool ok = Done("Taking profit");
      // The rest must never be left without its stop.
      ReadPosition();
      if(g_side != 0 && g_sl == 0 && stop > 0) { trade.PositionModify(g_tickets[0], stop, target); if(!Done("Restoring the stop")) CloseAll("the stop could not be restored"); }
      return ok;
     }
   double left = lots, step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   for(int i = 0; i < ArraySize(g_tickets) && left > step / 2; i++)
     {
      if(!PositionSelectByTicket(g_tickets[i])) continue;
      double has = PositionGetDouble(POSITION_VOLUME), part = MathMin(left, has);
      if(part >= has - step / 2) trade.PositionClose(g_tickets[i]); else trade.PositionClosePartial(g_tickets[i], NormalizeDouble(part, 8));
      if(!Done("Taking profit")) return false;
      left -= part;
     }
   return true;
  }
double LotsFor(int side, double entry, double stop, double share)
  {
   double loss = 0, money = AccountInfoDouble(ACCOUNT_EQUITY) * RiskPercent / 100 * share;
   if(!OrderCalcProfit(side > 0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, _Symbol, 1.0, entry, stop, loss) || loss >= 0) return 0;
   return TidyLots(money / -loss);
  }
bool Send(int side, double lots, double stop, double target, string note)
  {
   if(side > 0) trade.Buy(lots, _Symbol, 0, Tidy(stop), target > 0 ? Tidy(target) : 0, note);
   else trade.Sell(lots, _Symbol, 0, Tidy(stop), target > 0 ? Tidy(target) : 0, note);
   return Done("The order");
  }

//--- Optional stop for the day, measured on the whole account from the server's midnight.
bool DayStopped()
  {
   if(DailyLossPercent <= 0) return false;
   double day = (double)FloorDiv((long)TimeCurrent(), DAY_S), equity = AccountInfoDouble(ACCOUNT_EQUITY);
   if(Get("lossday", -1) != day) { Put("lossday", day); Put("daystart", MathMax(equity, AccountInfoDouble(ACCOUNT_BALANCE))); Put("stopped", 0); }
   if(Get("stopped", 0) == 0 && equity <= Get("daystart", equity) * (1 - DailyLossPercent / 100)) { Put("stopped", 1); Print("Daily loss limit reached. No trades until tomorrow, server time."); }
   return Get("stopped", 0) == 1;
  }

//--- Partial profits and adds, checked on every tick.
void Legs()
  {
   if(LEGS == 0 || g_side == 0) return;
   double risk = Get("risk", 0), first = Get("first", 0), entry = Get("entry", 0);
   if(risk <= 0 || first <= 0) return;
   for(int k = 0; k < LEGS; k++)
     {
      string id = "leg" + IntegerToString(k);
      if(Get(id, 1) == 1) continue;
      double price = g_side > 0 ? SymbolInfoDouble(_Symbol, SYMBOL_BID) : SymbolInfoDouble(_Symbol, SYMBOL_ASK), level = entry + g_side * LEG_R[k] * risk;
      if(LEG_R[k] > 0 ? (price - level) * g_side < 0 : (price - level) * g_side > 0) continue;
      // Marked first, so a refused order is reported once and never repeated on every tick.
      Put(id, 1);
      if(LEG_ADD[k])
        {
         double lots = TidyLots(first * LEG_PART[k]);
         if(lots > 0) Send(g_side, lots, g_sl, g_tp, "add"); else Print("An add was skipped: it is below the broker's smallest size.");
        }
      else
        {
         double lots = TidyLots(MathMin(first * LEG_PART[k], g_lots));
         if(lots <= 0) Print("A partial profit was skipped: it is below the broker's smallest size.");
         else if(lots >= g_lots - 0.0000001) { CloseAll("target"); return; }
         else Reduce(lots);
        }
      ReadPosition();
      if(g_side == 0) return;
     }
  }

//--- Bars
Series g_bars;
bool LoadBars()
  {
   MqlRates r[];
   ArraySetAsSeries(r, false);
   int want = HistoryBars * (int)(BASE_SEC / SOURCE_SEC), got = CopyRates(_Symbol, SOURCE_TF, 1, want, r);
   if(got < 2) return false;
   long now = ToUtc((long)iTime(_Symbol, SOURCE_TF, 0));
   g_bars.n = 0;
   g_bars.sec = BASE_SEC;
   for(int i = 0; i < got; i++)
     {
      long t = ToUtc((long)r[i].time);
      if(BASE_SEC == SOURCE_SEC) { AddBar(g_bars, t, r[i].open, r[i].high, r[i].low, r[i].close, (double)r[i].tick_volume); continue; }
      long b = FloorDiv(t, BASE_SEC) * BASE_SEC;
      int k = g_bars.n - 1;
      if(k < 0 || g_bars.t[k] != b) AddBar(g_bars, b, r[i].open, r[i].high, r[i].low, r[i].close, (double)r[i].tick_volume);
      else { g_bars.h[k] = MathMax(g_bars.h[k], r[i].high); g_bars.l[k] = MathMin(g_bars.l[k], r[i].low); g_bars.c[k] = r[i].close; g_bars.v[k] += (double)r[i].tick_volume; }
     }
   // Only finished bars count.
   while(g_bars.n > 0 && g_bars.t[g_bars.n - 1] + BASE_SEC > now) g_bars.n--;
   return g_bars.n > 1;
  }

void Enter(int side, int i, long now)
  {
   double quote = side > 0 ? SymbolInfoDouble(_Symbol, SYMBOL_ASK) : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double risk = StopDistance(side, i, quote);
   if(!Ok(risk) || risk <= 0 || risk < quote * 0.000001 || quote - side * risk <= 0) { Print("Signal skipped: no usable stop."); return; }
   double stop = quote - side * risk, target = 0;
   if(HAS_TARGET) { double d = TargetDistance(side, i, quote, risk); if(!Ok(d) || d <= 0) { Print("Signal skipped: no usable target."); return; } target = quote + side * d; }
   double lots = LotsFor(side, quote, stop, FIRST_SHARE);
   if(lots <= 0) { Print("Signal skipped: ", DoubleToString(RiskPercent, 2), "% risk is below the broker's smallest size for this stop."); return; }
   if(!Send(side, lots, stop, target, "entry")) return;
   ReadPosition();
   if(g_side == 0) return;
   // 1R is measured from the real fill, the stop stays where it was planned.
   double real = (g_avg - stop) * side;
   Put("entry", g_avg); Put("risk", real > 0 ? real : risk); Put("mfe", g_avg); Put("held", 0); Put("first", g_lots); Put("since", (double)now);
   for(int k = 0; k < LEGS; k++) Put("leg" + IntegerToString(k), 0);
   Put("trades", Get("trades", 0) + 1);
  }

void OnBar(long now)
  {
   if(!LoadBars()) return;
   int n = g_bars.n, i = n - 1;
   long closed = g_bars.t[i] + BASE_SEC, seen = (long)Get("bar", 0);
   if(g_bars.t[i] <= seen) return;
   Put("bar", (double)g_bars.t[i]);
   if(!Rules(g_bars)) return;
   bool left = false;
   if(g_side != 0)
     {
      double entry = Get("entry", g_avg), risk = Get("risk", 0), mfe = Get("mfe", entry), stop = g_sl;
      long since = (long)Get("since", 0);
      for(int k = 0; k < n; k++)
         if(g_bars.t[k] > seen && g_bars.t[k] >= since) { Put("held", Get("held", 0) + 1); mfe = g_side > 0 ? MathMax(mfe, g_bars.h[k]) : MathMin(mfe, g_bars.l[k]); }
      Put("mfe", mfe);
      if(risk > 0)
        {
         double bestR = (mfe - entry) * g_side / risk;
         if(BREAKEVEN_R > 0 && bestR >= BREAKEVEN_R && (g_avg - stop) * g_side > 0) stop = g_avg;
         if(HAS_TRAIL && bestR >= TRAIL_AFTER_R) { double d = TrailDistance(g_side, i, entry, risk); if(Ok(d) && d > 0 && (mfe - g_side * d - stop) * g_side > 0) stop = mfe - g_side * d; }
        }
      string why = "";
      if(ExitRule(g_side, i)) why = "exit rule";
      else if(MAX_BARS > 0 && Get("held", 0) >= MAX_BARS) why = "time";
      else if(CLOSE_AT_SESSION_END && !HoursOk(closed)) why = "session end";
      else if(CLOSE_BEFORE_NEWS && NewsAhead(closed, MathMax(NEWS_PAD, BASE_SEC))) why = "news ahead";
      double price = g_side > 0 ? SymbolInfoDouble(_Symbol, SYMBOL_BID) : SymbolInfoDouble(_Symbol, SYMBOL_ASK);
      if(why == "" && (Tidy(stop) - g_sl) * g_side > 0) { if((price - stop) * g_side <= 0) why = "price is past the new stop"; else MoveStop(stop); }
      if(why != "") { CloseAll(why); left = true; }
     }
   if(left || g_side != 0) return;
   if(!Hedging() && g_foreign) return;
   // After a restart the last signal may be old. A late entry is a different trade from the one that was tested.
   if(now - closed > MathMin(60, BASE_SEC / 2) && seen != 0 && !MQLInfoInteger(MQL_TESTER)) return;
   if(seen == 0 || g_clockBad || Get("stopped", 0) == 1 || !HoursOk(closed)) return;
   if(NEWS_PAD > 0 && NearNews(closed, NEWS_PAD)) return;
   if(CLOSE_BEFORE_NEWS && NewsAhead(closed, MathMax(NEWS_PAD, BASE_SEC))) return;
   double day = (double)FloorDiv(closed, DAY_S);
   if(Get("tradeday", -1) != day) { Put("tradeday", day); Put("trades", 0); }
   if(MAX_TRADES > 0 && Get("trades", 0) >= MAX_TRADES) return;
   bool up = LongRule(i), down = ShortRule(i);
   if(up != down) Enter(up ? 1 : -1, i, closed);
  }

int OnInit()
  {
   g_prefix = "TP_" + IntegerToString(MagicNumber) + "_" + _Symbol + "_";
   if(StringLen(g_prefix) > 40) g_prefix = StringSubstr(g_prefix, 0, 40);
   trade.SetExpertMagicNumber(MagicNumber);
   trade.SetTypeFillingBySymbol(_Symbol);
   trade.SetDeviationInPoints(50);
   if(RiskPercent <= 0 || RiskPercent > 10) { Print("RiskPercent must be above 0 and at most 10."); return INIT_PARAMETERS_INCORRECT; }
   // A tester run starts clean. On a chart, an open trade is picked up where it was left.
   if(MQLInfoInteger(MQL_TESTER)) GlobalVariablesDeleteAll(g_prefix);
   return INIT_SUCCEEDED;
  }

void OnTick()
  {
   ReadPosition();
   if(DayStopped() && g_side != 0) CloseAll("daily loss limit");
   Legs();
   static long last = 0;
   long bar = (long)iTime(_Symbol, SOURCE_TF, 0);
   if(bar == 0 || bar == last) return;
   last = bar;
   if(!MQLInfoInteger(MQL_TESTER))
     {
      // The computer's own clock tells us how far ahead the broker's is. The tester can't check this.
      long real = (long)MathRound((double)((long)TimeTradeServer() - (long)TimeGMT()) / 900) * 900, set = ServerOffset((long)TimeTradeServer());
      g_clockBad = real != set;
      if(g_clockBad && g_warned != FloorDiv(bar, DAY_S)) { g_warned = FloorDiv(bar, DAY_S); Alert("No new trades: this broker's clock is ", DoubleToString(real / 3600.0, 2), " hours ahead of UTC, but the EA is set to ", DoubleToString(set / 3600.0, 2), ". Change BrokerClock in the inputs."); }
     }
   OnBar(ToUtc((long)TimeCurrent()));
  }
`;
