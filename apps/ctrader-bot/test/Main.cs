// Runs the robot's trading code over price history with a small pretend broker, for packages/core/test/bot.test.ts.
using System; using System.Collections.Generic; using System.Globalization; using System.IO; using System.Linq; using TradingPro;
var inv = CultureInfo.InvariantCulture; var bars = new Series();
foreach (var line in File.ReadLines(args[1])) { var p = line.Split(','); bars.Add(long.Parse(p[0], inv), double.Parse(p[1], inv), double.Parse(p[2], inv), double.Parse(p[3], inv), double.Parse(p[4], inv), double.Parse(p[5], inv)); }
bars.Sec = long.Parse(args[2], inv);
if (args[0] == "values")
{
    // One strategy a line; prints each one's stop (or long rule) for every bar.
    foreach (var code in File.ReadLines(args[3])) { var s = Strategy.Parse(code.Substring(2)); s.Evaluate(bars); Console.WriteLine(string.Join(" ", s.Values(code[0] == 'r' ? s.LongNode : s.StopNode).Select(x => x.ToString("R", inv)))); }
    return 0;
}
var guard = args.Length > 6 ? new GuardSettings { Size = double.Parse(args[6], inv), DailyPct = double.Parse(args[7], inv), TotalPct = double.Parse(args[8], inv), Zone = 0 } : new GuardSettings();
var broker = new Fake(bars, args[4]); int restart = args.Length > 5 ? int.Parse(args[5], inv) : 0;
Engine Make() => new(Strategy.Parse(File.ReadAllText(args[3])), broker, 0, guard);
broker.Run(int.Parse(Environment.GetEnvironmentVariable("WARM")!, inv), Make, restart);
return 0;

sealed class Fake : IPlatform
{
    readonly Series b; readonly List<Held> book = new(); readonly List<(long t, double pnl)> closed = new(); readonly List<long> entries = new(); int at, next = 1; double px, balance = 100_000, startEquity, firstPrice; long clock, startTime; int startSide;
    public Fake(Series bars, string symbol) { b = bars; Symbol = symbol; }
    public string Symbol { get; } public long Now => clock; public bool Testing => true; public double Bid => px; public double Ask => px; public double Balance => balance; public double Equity => balance + book.Sum(x => Pnl(x, px));
    static double Pnl(Held x, double p) => (p - x.Price) * x.Side * x.Units;
    public Series Load(int count, long sec, out long now) { if (sec != b.Sec) throw new Exception("wrong bar length"); now = b.T[at]; var o = new Series { Sec = sec }; for (int i = Math.Max(0, at - count); i < at; i++) o.Add(b.T[i], b.O[i], b.H[i], b.L[i], b.C[i], b.V[i]); return o; }
    public double RoundUnits(double u) => Math.Floor(u / 0.0001 + 1e-6) * 0.0001;
    public double UnitsFor(double money, double distance) => RoundUnits(money / distance);
    public List<Held> Mine() => book.Select(x => new Held { Id = x.Id, Side = x.Side, Units = x.Units, Price = x.Price, Stop = x.Stop, Target = x.Target, Time = x.Time, Note = x.Note }).ToList();
    public bool Open(int side, double units, double stop, double target, string note) { if (book.Count == 0) { startEquity = balance; startTime = clock; firstPrice = px; startSide = side; } if (note != "add") entries.Add(clock); book.Add(new Held { Id = next++, Side = side, Units = units, Price = px, Stop = stop, Target = target, Time = clock, Note = note }); return true; }
    public bool Move(int id, double stop, double target) { var x = book.Find(y => y.Id == id); if (x == null || (px - stop) * x.Side <= 0) return false; x.Stop = stop; x.Target = target; return true; }
    void Settle(Held x, double units, double p) { double u = Math.Min(units, x.Units), r = (p - x.Price) * x.Side * u; balance += r; closed.Add((clock, r)); x.Units -= u; if (x.Units < 1e-9) book.Remove(x); if (book.Count == 0) Console.WriteLine(string.Join(",", new[] { startSide, startTime, firstPrice, clock, p, balance - startEquity, startEquity }.Select(v => v.ToString("R", CultureInfo.InvariantCulture)))); }
    public bool Reduce(int id, double units) { Settle(book.Find(y => y.Id == id)!, units, px); return true; }
    public bool Close(int id) { Settle(book.Find(y => y.Id == id)!, double.MaxValue, px); return true; }
    public int EntriesSince(long t) => entries.Count(x => x >= t);
    public double ClosedSince(long t) => closed.Where(x => x.t >= t).Sum(x => x.pnl);
    public double OpenRisk() => book.Sum(x => Math.Max(0, Pnl(x, px) - Pnl(x, x.Stop)));
    public void Say(string text) => Console.Error.WriteLine(clock + " " + text);
    void Tick(Engine e, double p, bool gap) { px = p; foreach (var x in book.ToArray()) if (x.Stop > 0 && (p - x.Stop) * x.Side <= 0) Settle(x, double.MaxValue, gap ? p : x.Stop); else if (x.Target > 0 && (p - x.Target) * x.Side >= 0) Settle(x, double.MaxValue, gap ? p : x.Target); e.Tick(); }
    public void Run(int warm, Func<Engine> make, int restart)
    {
        var e = make();
        for (at = warm; at < b.N; at++)
        {
            clock = b.T[at]; Tick(e, b.O[at], true);
            // The robot loses its memory here and has to pick everything up again, as after a cloud restart.
            if (restart > 0 && (at - warm) % restart == restart - 1) { e = make(); e.Tick(); }
            bool sh = book.Count > 0 && book[0].Side < 0; double from = b.O[at]; clock = b.T[at] + 1;
            foreach (double to in new[] { sh ? b.H[at] : b.L[at], sh ? b.L[at] : b.H[at], b.C[at] }) { for (int k = 1; k <= 60; k++) Tick(e, from + (to - from) * k / 60, false); from = to; }
        }
    }
}
