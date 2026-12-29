/** Writes the news dates from @tp/core into the robot. Run: npx tsx apps/ctrader-bot/generate.ts */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { NEWS } from "@tp/core";
const bit = { us: 1, eu: 2, uk: 4, jp: 8 }, rows = NEWS.map((e) => `${e.t / 1000},${bit[e.region]}`);
const names = [[2, ["EUR", "DE30", "DE40", "GER30", "GER40", "DAX", "EU50", "EUSTX", "STOXX", "FRA40", "FR40", "ESP35", "IT40"]], [4, ["GBP", "UK100", "FTSE"]], [8, ["JPY", "JP225", "JPN225", "NIKKEI", "NI225"]]] as const;
writeFileSync(join(import.meta.dirname, "TradingPro/News.cs"), `// Made by generate.ts from packages/core/src/news.ts. Don't edit by hand.
namespace TradingPro
{
    public static class News
    {
        // Seconds in UTC, and whose news: 1 US, 2 euro area, 4 UK, 8 Japan (a three-hour window, as no exact time is published).
        static readonly long[] At = {
${Array.from({ length: Math.ceil(rows.length / 8) }, (_, i) => `            ${rows.slice(i * 8, i * 8 + 8).join(", ")},`).join("\n")}
        };
        static int Mask(string symbol)
        {
            string s = symbol.ToUpperInvariant(); int m = 1;
${names.map(([b, n]) => `            foreach (var x in new[] { ${n.map((x) => `"${x}"`).join(", ")} }) if (s.Contains(x)) { m |= ${b}; break; }`).join("\n")}
            return m;
        }
        public static bool Near(string symbol, long t, long pad) { int m = Mask(symbol); for (int i = 0; i < At.Length; i += 2) if ((At[i + 1] & m) != 0 && t >= At[i] - pad && t <= At[i] + (At[i + 1] == 8 ? 10800 : 0) + pad) return true; return false; }
        public static bool Ahead(string symbol, long t, long within) { int m = Mask(symbol); for (int i = 0; i < At.Length; i += 2) if ((At[i + 1] & m) != 0 && At[i] > t && At[i] <= t + within) return true; return false; }
    }
}
`);
