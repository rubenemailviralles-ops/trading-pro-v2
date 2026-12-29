import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const ENGINE_URL = process.env.ENGINE_URL ?? `http://127.0.0.1:${process.env.ENGINE_PORT ?? 4100}`;

/** The engine writes its token to an owner-only file on first start; an environment variable overrides it. */
export function engineToken(): string | null {
  if (process.env.ENGINE_TOKEN) return process.env.ENGINE_TOKEN;
  try { return readFileSync(resolve(process.cwd(), "../..", process.env.DATA_DIR ?? "data", "engine.token"), "utf8").trim(); } catch { return null; }
}

export const SESSION_COOKIE = "tp_session";
const WEEK = 7 * 86_400_000;
const mac = (exp: string, password: string) => createHmac("sha256", `trading-pro/session/${engineToken() ?? ""}/${password}`).update(exp).digest("base64url");
export const eq = (a: string, b: string) => {
  const h = (s: string) => createHmac("sha256", "cmp").update(s).digest();
  return timingSafeEqual(h(a), h(b));
};
export function newSession(password: string): { value: string; maxAge: number } {
  const exp = String(Date.now() + WEEK);
  return { value: `${exp}.${mac(exp, password)}`, maxAge: WEEK / 1000 };
}
export function validSession(v: string | undefined, password: string): boolean {
  const [exp, sig] = (v ?? "").split(".");
  return !!exp && !!sig && Number(exp) > Date.now() && eq(sig, mac(exp, password));
}

/** Web addresses besides this server's own that may use it after signing in: the app on GitHub Pages. */
const ORIGINS = (process.env.APP_ORIGINS ?? "https://rubenemailviralles-ops.github.io").split(",").map((s) => s.trim()).filter(Boolean);
/** The calling page's origin, if it is another site that has been allowed. Needs a password set. */
export function linkedOrigin(h: Headers): string | null {
  const o = h.get("origin");
  return o && process.env.APP_PASSWORD && ORIGINS.includes(o) ? o : null;
}
