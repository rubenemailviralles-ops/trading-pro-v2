/** Plain English to script with Claude, checked by the real compiler. Falls back to the offline rules. */
import { FUNCTIONS, SOURCES, compile, translate, type Translation } from "@tp/core";
import { request, type Fetch } from "./http";

const reference = () => `You convert trading strategy descriptions into a small rule language. Reply with JSON only:
{"script": string, "assumptions": string[], "unread": string[]}
"assumptions": choices you made that the user did not state. "unread": parts of the request the language cannot express. Never drop a requirement silently.

LANGUAGE (one statement per line, # starts a comment, a line starting with and/or continues the previous one)
strategy "Name"
name = expression                      define a value, e.g. ema20 = ema(close, 20)
long when CONDITION / short when CONDITION
exit long when CONDITION / exit short when CONDITION
stop DISTANCE | stop 1.5% | stop at PRICE | stop long at PRICE and, on its own line, stop short at PRICE     (required)
target 3R | target 2% | target DISTANCE | target long at PRICE
trail DISTANCE after 1R | trail 1.5% | trail 1R after 2R
breakeven at 1R
exit after 20 bars
session asia, london, newyork          only enter in these sessions
between 09:30 and 16:00 newyork        zones: utc, london, newyork, tokyo
close at session end
days mon, tue, wed, thu, fri
max 3 trades per day
risk 1%
Operators: + - * / > < >= <= == != and or not, "crosses above", "crosses below", x[3] = value 3 bars ago, EXPR on 4h = higher timeframe.
Values: ${Object.keys(SOURCES).join(", ")}
Functions: ${Object.entries(FUNCTIONS).map(([k, d]) => `${k}(${d.args.join(", ")}): ${d.doc}`).join("; ")}
Rules: highest/lowest include the current bar, so a breakout needs highest(high, 20)[1]. Names can't reuse built-in words. If the user mentions only one direction, write only that one. If no stop is given use 2 * atr(14) and list it as an assumption.`;

export async function translateWithAi(text: string, key: string, model: string, f: Fetch = fetch): Promise<Translation> {
  const messages: { role: "user" | "assistant"; content: string }[] = [{ role: "user", content: text }];
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await request<{ content: { type: string; text?: string }[] }>("Claude", "https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 4000, system: reference(), messages }),
    }, f);
    const raw = r.content.filter((c) => c.type === "text").map((c) => c.text).join("");
    let problem: string;
    try {
      const j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { script: string; assumptions?: string[]; unread?: string[] };
      const c = compile(String(j.script));
      if (c.ok) return { script: j.script.trim() + "\n", assumptions: (j.assumptions ?? []).map(String), unread: (j.unread ?? []).map(String), by: "ai" };
      problem = `The script does not compile:\n${c.errors.map((e) => `line ${e.line}: ${e.message}`).join("\n")}`;
    } catch { problem = "That was not valid JSON."; }
    messages.push({ role: "assistant", content: raw || "{}" }, { role: "user", content: `${problem}\nReply with the corrected JSON only.` });
  }
  const t = translate(text);
  return { ...t, assumptions: ["The AI model's script did not compile, so this came from the built-in reader", ...t.assumptions] };
}
