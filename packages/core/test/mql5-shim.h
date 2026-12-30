// Just enough of MetaTrader 5 to run an exported EA in a test: price history, a tick clock and a small broker.
#include <cfloat>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <iostream>
#include <map>
#include <string>
#include <vector>
typedef std::string string; typedef long datetime; typedef unsigned long ulong; typedef unsigned int uint;
template <class T> struct Arr { std::vector<T> v; T &at(long i) { if (i < 0 || i >= (long)v.size()) { fprintf(stderr, "array out of range\n"); exit(9); } return v[i]; } T &operator[](long i) { return at(i); } const T &operator[](long i) const { return const_cast<Arr *>(this)->at(i); } };
template <class T> int ArrayResize(Arr<T> &a, int n, int = 0) { a.v.resize(n); return n; }
template <class T> int ArraySize(const Arr<T> &a) { return a.v.size(); }
template <class T, size_t N> int ArraySize(const T (&)[N]) { return N; }
template <class T> void ArraySetAsSeries(Arr<T> &, bool) {}
template <class T> void ZeroMemory(T &x) { memset(&x, 0, sizeof x); }
template <class A, class B> auto MathMax(A a, B b) { typedef typename std::common_type<A, B>::type C; return (C)a > (C)b ? (C)a : (C)b; }
template <class A, class B> auto MathMin(A a, B b) { typedef typename std::common_type<A, B>::type C; return (C)a < (C)b ? (C)a : (C)b; }
#define MathAbs std::fabs
#define MathSqrt std::sqrt
#define MathLog std::log
#define MathExp std::exp
#define MathArctan std::atan
#define MathCos std::cos
#define MathCeil std::ceil
#define MathFloor std::floor
#define MathRound std::round
bool MathIsValidNumber(double x) { return std::isfinite(x); }
double NormalizeDouble(double x, int d) { double k = std::pow(10, d); return std::round(x * k) / k; }
struct MqlDateTime { int year, mon, day, hour, min, sec, day_of_week, day_of_year; };
datetime StructToTime(const MqlDateTime &d) { tm t{}; t.tm_year = d.year - 1900; t.tm_mon = d.mon - 1; t.tm_mday = d.day; t.tm_hour = d.hour; t.tm_min = d.min; t.tm_sec = d.sec; return timegm(&t); }
bool TimeToStruct(datetime x, MqlDateTime &d) { time_t q = x; tm t; gmtime_r(&q, &t); d = {t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec, t.tm_wday, t.tm_yday}; return true; }
string IntegerToString(long x) { return std::to_string(x); }
string DoubleToString(double x, int d) { char b[64]; snprintf(b, 64, "%.*f", d, x); return b; }
int StringLen(const string &s) { return s.size(); }
string StringSubstr(const string &s, int a, int n) { return s.substr(a, n); }
bool StringToUpper(string &s) { for (auto &c : s) c = toupper(c); return true; }
int StringFind(const string &s, const string &x) { auto p = s.find(x); return p == string::npos ? -1 : (int)p; }
template <class... A> void Print(A... a) { ((std::cerr << a), ...); std::cerr << "\n"; }
template <class... A> void Alert(A... a) { Print(a...); }
enum { PERIOD_M1 = 60, PERIOD_M5 = 300, PERIOD_M15 = 900, PERIOD_M30 = 1800, PERIOD_H1 = 3600 };
enum { SYMBOL_BID, SYMBOL_ASK, SYMBOL_TRADE_TICK_SIZE, SYMBOL_VOLUME_STEP, SYMBOL_VOLUME_MAX, SYMBOL_VOLUME_MIN, ACCOUNT_EQUITY, ACCOUNT_BALANCE, ACCOUNT_MARGIN_MODE, POSITION_SYMBOL, POSITION_MAGIC, POSITION_VOLUME, POSITION_TYPE, POSITION_PRICE_OPEN, POSITION_SL, POSITION_TP, MQL_TESTER };
enum { ACCOUNT_MARGIN_MODE_RETAIL_NETTING = 0, ACCOUNT_MARGIN_MODE_RETAIL_HEDGING = 2, POSITION_TYPE_BUY = 0, POSITION_TYPE_SELL = 1, ORDER_TYPE_BUY = 0, ORDER_TYPE_SELL = 1, INIT_SUCCEEDED = 0, INIT_PARAMETERS_INCORRECT = 1, TRADE_RETCODE_DONE = 10009, TRADE_RETCODE_DONE_PARTIAL = 10010, TRADE_RETCODE_PLACED = 10008, TRADE_RETCODE_NO_CHANGES = 10025 };
struct MqlRates { datetime time; double open, high, low, close; long tick_volume; };
struct Pos { ulong ticket; int side; double lots, price, sl, tp; long magic; };
string _Symbol = "TEST"; int _Digits = 6;
std::vector<MqlRates> hist; size_t at_bar = 0; double px = 0, balance = 100000; long clock_now = 0; bool netting = false; ulong next_ticket = 1; std::vector<Pos> book; Pos *sel = nullptr; std::map<string, double> gv;
double pnl(const Pos &p, double x) { return (x - p.price) * p.side * p.lots; }
double equity() { double e = balance; for (auto &p : book) e += pnl(p, px); return e; }
int CopyRates(const string &, int, int start, int count, Arr<MqlRates> &out) { long end = (long)at_bar - start, from = std::max(0L, end - count + 1); out.v.clear(); if (end >= from) out.v.assign(hist.begin() + from, hist.begin() + end + 1); return out.v.size(); }
datetime iTime(const string &, int, int) { return hist[at_bar].time; }
datetime TimeCurrent() { return clock_now; } datetime TimeTradeServer() { return clock_now; } datetime TimeGMT() { return clock_now; }
double SymbolInfoDouble(const string &, int k) { switch (k) { case SYMBOL_BID: case SYMBOL_ASK: return px; case SYMBOL_TRADE_TICK_SIZE: return 0.000001; case SYMBOL_VOLUME_STEP: case SYMBOL_VOLUME_MIN: return 0.0001; default: return 1e9; } }
double AccountInfoDouble(int k) { return k == ACCOUNT_EQUITY ? equity() : balance; }
long AccountInfoInteger(int) { return netting ? ACCOUNT_MARGIN_MODE_RETAIL_NETTING : ACCOUNT_MARGIN_MODE_RETAIL_HEDGING; }
int MQLInfoInteger(int) { return 1; }
bool GlobalVariableCheck(const string &n) { return gv.count(n); } double GlobalVariableGet(const string &n) { return gv[n]; } void GlobalVariableSet(const string &n, double v) { gv[n] = v; }
int GlobalVariablesDeleteAll(const string &) { gv.clear(); return 0; }
bool OrderCalcProfit(int type, const string &, double lots, double open, double close, double &out) { out = (close - open) * lots * (type == ORDER_TYPE_BUY ? 1 : -1); return true; }
int PositionsTotal() { return book.size(); } ulong PositionGetTicket(int i) { sel = &book[i]; return sel->ticket; }
bool PositionSelectByTicket(ulong t) { for (auto &p : book) if (p.ticket == t) { sel = &p; return true; } return false; }
string PositionGetString(int) { return _Symbol; }
long PositionGetInteger(int k) { return k == POSITION_MAGIC ? sel->magic : sel->side > 0 ? POSITION_TYPE_BUY : POSITION_TYPE_SELL; }
double PositionGetDouble(int k) { return k == POSITION_VOLUME ? sel->lots : k == POSITION_PRICE_OPEN ? sel->price : k == POSITION_SL ? sel->sl : sel->tp; }
// One line per finished trade: side, entry time, first price, exit time, last price, profit, equity at entry.
double start_equity = 0, first_price = 0; long start_time = 0; int start_side = 0;
void settle(ulong t, double lots, double x) { for (size_t i = 0; i < book.size(); i++) if (book[i].ticket == t) { Pos p = book[i]; p.lots = std::min(lots, p.lots); balance += pnl(p, x); book[i].lots -= p.lots; if (book[i].lots < 1e-9) book.erase(book.begin() + i); if (book.empty()) printf("%d,%ld,%.8f,%ld,%.8f,%.8f,%.8f\n", start_side, start_time, first_price, clock_now, x, balance - start_equity, start_equity); return; } }
struct CTrade {
  long magic = 0; uint code = 0; void SetExpertMagicNumber(long m) { magic = m; } void SetTypeFillingBySymbol(const string &) {} void SetDeviationInPoints(int) {}
  uint ResultRetcode() { return code; } string ResultRetcodeDescription() { return "refused " + std::to_string(code); }
  bool open(int side, double lots, double sl, double tp) {
    code = TRADE_RETCODE_DONE;
    if (sl > 0 && (px - sl) * side <= 0) { code = 10016; return false; }
    if (netting && !book.empty()) { Pos &p = book[0]; if (p.side != side) { settle(p.ticket, lots, px); return true; } p.price = (p.price * p.lots + px * lots) / (p.lots + lots); p.lots += lots; p.sl = sl; p.tp = tp; return true; }
    if (book.empty()) { start_equity = balance; start_time = clock_now; first_price = px; start_side = side; }
    book.push_back({next_ticket++, side, lots, px, sl, tp, magic}); return true;
  }
  bool Buy(double lots, const string &, double, double sl, double tp, const string &) { return open(1, lots, sl, tp); }
  bool Sell(double lots, const string &, double, double sl, double tp, const string &) { return open(-1, lots, sl, tp); }
  bool PositionClose(ulong t) { code = TRADE_RETCODE_DONE; settle(t, 1e18, px); return true; }
  bool PositionClosePartial(ulong t, double lots) { code = netting ? 10013 : TRADE_RETCODE_DONE; if (!netting) settle(t, lots, px); return !netting; }
  bool PositionModify(ulong t, double sl, double tp) { for (auto &p : book) if (p.ticket == t) { if ((px - sl) * p.side <= 0) { code = 10016; return false; } p.sl = sl; p.tp = tp; code = TRADE_RETCODE_DONE; return true; } code = 10013; return false; }
};
int OnInit(); void OnTick();
void tick(double x, bool gap) {
  px = x;
  // Stops and targets rest at the broker, so they fill before the EA sees the tick.
  for (size_t i = book.size(); i-- > 0;) { Pos p = book[i]; if (p.sl > 0 && (x - p.sl) * p.side <= 0) settle(p.ticket, 1e18, gap ? x : p.sl); else if (p.tp > 0 && (x - p.tp) * p.side >= 0) settle(p.ticket, 1e18, gap ? x : p.tp); }
  OnTick();
}
int run(int argc, char **argv) {
  netting = argc > 2 && string(argv[2]) == "netting"; size_t warm = atol(argv[3]);
  FILE *f = fopen(argv[1], "r"); MqlRates r; while (fscanf(f, "%ld,%lf,%lf,%lf,%lf,%ld", &r.time, &r.open, &r.high, &r.low, &r.close, &r.tick_volume) == 6) hist.push_back(r);
  at_bar = warm; px = hist[warm].open; clock_now = hist[warm].time; if (OnInit() != INIT_SUCCEEDED) return 2;
  for (at_bar = warm; at_bar < hist.size(); at_bar++) {
    const MqlRates &b = hist[at_bar]; clock_now = b.time; tick(b.open, true);
    // The losing side of the bar first, as the app assumes. With no trade open the order doesn't matter.
    double a = b.low, c = b.high; if (!book.empty() && book[0].side < 0) { a = b.high; c = b.low; }
    double from = b.open; for (double to : {a, c, b.close}) { for (int k = 1; k <= 60; k++) { clock_now = b.time + 1; tick(from + (to - from) * k / 60, false); } from = to; }
  }
  return 0;
}
