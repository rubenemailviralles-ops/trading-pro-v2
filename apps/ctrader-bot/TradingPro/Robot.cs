// Connects the trading in Engine.cs to cTrader. Needs no special access rights, so it can run in cTrader's cloud.
using System;
using System.Collections.Generic;
using System.Linq;
using cAlgo.API;
using cAlgo.API.Internals;
using TradingPro;

namespace cAlgo.Robots
{
    public enum GuardDay { Prague, UTC, London, NewYork }

    [Robot(TimeZone = TimeZones.UTC, AccessRights = AccessRights.None)]
    public class TradingProRobot : Robot, IPlatform
    {
        [Parameter("Strategy line", DefaultValue = "", Group = "Strategy")] public string Code { get; set; }
        [Parameter("Risk per trade, % (0 = as in the strategy)", DefaultValue = 0, MinValue = 0, MaxValue = 10, Group = "Strategy")] public double RiskPercent { get; set; }
        [Parameter("Name (one per running robot)", DefaultValue = "Trading Pro", Group = "Strategy")] public string Label { get; set; }
        [Parameter("Challenge size (0 = guard off)", DefaultValue = 0, MinValue = 0, Group = "Prop firm guard")] public double GuardSize { get; set; }
        [Parameter("Daily loss limit, %", DefaultValue = 5, MinValue = 0, MaxValue = 100, Group = "Prop firm guard")] public double GuardDaily { get; set; }
        [Parameter("Total loss limit, %", DefaultValue = 10, MinValue = 0, MaxValue = 100, Group = "Prop firm guard")] public double GuardTotal { get; set; }
        [Parameter("Stop at, % of each limit", DefaultValue = 80, MinValue = 10, MaxValue = 95, Group = "Prop firm guard")] public double GuardStopAt { get; set; }
        [Parameter("The firm's day starts at midnight in", DefaultValue = GuardDay.Prague, Group = "Prop firm guard")] public GuardDay GuardZone { get; set; }

        Engine engine; Bars bars; long barSec; bool busy;

        protected override void OnStart()
        {
            try
            {
                var s = Strategy.Parse(Code);
                if (Account.AccountType.ToString() != "Hedged" && s.Legs.Exists(l => l.Add)) throw new FormatException("This account merges trades in one market, so strategies that add to a trade can't run on it.");
                var guard = new GuardSettings { Size = GuardSize, DailyPct = GuardDaily, TotalPct = GuardTotal, StopAt = GuardStopAt / 100, Zone = GuardZone == GuardDay.Prague ? 4 : GuardZone == GuardDay.London ? 1 : GuardZone == GuardDay.NewYork ? 2 : 0 };
                engine = new Engine(s, this, RiskPercent, guard);
                barSec = engine.SourceSec;
                bars = MarketData.GetBars(FrameOf(barSec), SymbolName);
                Print("Trading Pro is running on {0}, {1}-minute bars{2}.", SymbolName, s.BaseSec / 60, guard.On ? ", prop firm guard on" : "");
                // Looks at the market now, so an open trade is picked up at once.
                Look();
                // The guard keeps watching when this market is quiet but others on the account are not.
                Timer.Start(TimeSpan.FromSeconds(5));
            }
            catch (FormatException e) { Print("NOT TRADING: " + e.Message); Stop(); }
        }
        static TimeFrame FrameOf(long sec) => sec switch { 60 => TimeFrame.Minute, 300 => TimeFrame.Minute5, 900 => TimeFrame.Minute15, 1800 => TimeFrame.Minute30, _ => TimeFrame.Hour };
        protected override void OnTick() => Look();
        protected override void OnTimer() => Look();
        void Look()
        {
            if (engine == null || busy) return;
            busy = true;
            try { engine.Tick(); } finally { busy = false; }
        }
        protected override void OnError(Error error) => Print("cTrader refused an order: {0}", error.Code);

        static long Sec(DateTime t) => (long)Math.Floor((DateTime.SpecifyKind(t, DateTimeKind.Utc) - DateTime.UnixEpoch).TotalSeconds);
        long IPlatform.Now => Sec(Server.TimeInUtc);
        bool IPlatform.Testing => IsBacktesting;
        string IPlatform.Symbol => SymbolName;
        double IPlatform.Bid => Symbol.Bid;
        double IPlatform.Ask => Symbol.Ask;
        double IPlatform.Equity => Account.Equity;
        double IPlatform.Balance => Account.Balance;
        void IPlatform.Say(string text) => Print(text);

        Series IPlatform.Load(int count, long sec, out long now)
        {
            while (bars.Count < count + 1 && bars.LoadMoreHistory() > 0) { }
            now = Sec(bars.OpenTimes.LastValue);
            long clock = Sec(Server.TimeInUtc);
            var o = new Series { Sec = sec };
            for (int i = Math.Max(0, bars.Count - count - 1); i < bars.Count; i++)
            {
                long t = Sec(bars.OpenTimes[i]);
                // The last bar is still being drawn, unless its time is over and no new price has come.
                if (t + sec > clock) break;
                o.Add(t, bars.OpenPrices[i], bars.HighPrices[i], bars.LowPrices[i], bars.ClosePrices[i], bars.TickVolumes[i]);
            }
            now = Math.Max(now, clock / sec * sec);
            return o;
        }
        /// Money lost by one unit over one unit of price.
        double PerUnit => Symbol.PipValue / Symbol.PipSize;
        public double RoundUnits(double units) { double v = Symbol.NormalizeVolumeInUnits(Math.Min(units, Symbol.VolumeInUnitsMax), RoundingMode.Down); return v >= Symbol.VolumeInUnitsMin && v <= units + 1e-9 ? v : 0; }
        double IPlatform.UnitsFor(double money, double distance) => RoundUnits(money / (distance * PerUnit));

        IEnumerable<Position> Ours() => Positions.Where(x => x.Label == Label && x.SymbolName == SymbolName);
        Position Find(int id) => Positions.FirstOrDefault(x => x.Id == id);
        List<Held> IPlatform.Mine() => Ours().OrderBy(x => x.EntryTime).Select(x => new Held { Id = x.Id, Side = x.TradeType == TradeType.Buy ? 1 : -1, Units = x.VolumeInUnits, Price = x.EntryPrice, Stop = x.StopLoss ?? 0, Target = x.TakeProfit ?? 0, Time = Sec(x.EntryTime), Note = x.Comment }).ToList();
        double Tidy(double price) => Math.Round(Math.Round(price / Symbol.TickSize) * Symbol.TickSize, Symbol.Digits);

        bool IPlatform.Open(int side, double units, double stop, double target, string note)
        {
            double quote = side > 0 ? Symbol.Ask : Symbol.Bid, pips = Math.Round((quote - stop) * side / Symbol.PipSize, 1);
            if (pips <= 0) { Print("Signal skipped: price is already past the stop."); return false; }
            // The order leaves with a stop the planned distance away, then it is set to the exact price.
            var r = ExecuteMarketOrder(side > 0 ? TradeType.Buy : TradeType.Sell, SymbolName, units, Label, pips, null, note);
            if (!r.IsSuccessful || r.Position == null) return false;
            if (!SetLevels(r.Position, stop, target)) { Print("The exact stop was refused, so the trade was closed at once."); ClosePosition(r.Position); return false; }
            return true;
        }
        bool SetLevels(Position p, double stop, double target) => p.ModifyStopLossPrice(Tidy(stop)).IsSuccessful && (target <= 0 || p.ModifyTakeProfitPrice(Tidy(target)).IsSuccessful);
        bool IPlatform.Move(int id, double stop, double target)
        {
            var p = Find(id);
            // Moves smaller than one tick would be sent again on every bar.
            if (p == null || p.StopLoss.HasValue && Math.Abs(p.StopLoss.Value - Tidy(stop)) < Symbol.TickSize / 2) return true;
            return p.ModifyStopLossPrice(Tidy(stop)).IsSuccessful;
        }
        bool IPlatform.Reduce(int id, double units) { var p = Find(id); return p != null && ClosePosition(p, units).IsSuccessful; }
        bool IPlatform.Close(int id) { var p = Find(id); return p == null || ClosePosition(p).IsSuccessful; }

        int IPlatform.EntriesSince(long t)
        {
            var ids = new HashSet<int>(Ours().Where(x => x.Comment != "add" && Sec(x.EntryTime) >= t).Select(x => x.Id));
            foreach (var x in History) if (x.Label == Label && x.SymbolName == SymbolName && x.Comment != "add" && Sec(x.EntryTime) >= t) ids.Add(x.PositionId);
            return ids.Count;
        }
        double IPlatform.ClosedSince(long t) => History.Where(x => Sec(x.ClosingTime) >= t).Sum(x => x.NetProfit);
        double IPlatform.OpenRisk()
        {
            double sum = 0;
            foreach (var x in Positions)
            {
                if (!x.StopLoss.HasValue) continue;
                var s = x.Symbol; double distance = x.TradeType == TradeType.Buy ? s.Bid - x.StopLoss.Value : x.StopLoss.Value - s.Ask;
                sum += Math.Max(0, distance) * x.VolumeInUnits * s.PipValue / s.PipSize;
            }
            return sum;
        }
    }
}
