import { STATIC } from "./links";

/** The published version this page was built from. Each deploy of the browser edition gets its own. */
export const BUILD = process.env.NEXT_PUBLIC_BUILD ?? "";
const MARK = "tp-updating", url = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/version.json`;
const mark = (): { build: string; at: number } | null => { try { return JSON.parse(sessionStorage.getItem(MARK) ?? "null"); } catch { return null; } };

/** The version now on the site when it isn't the one on the screen, otherwise null. Throws when the site can't be reached. */
export async function newerBuild(): Promise<string | null> {
  if (!STATIC || !BUILD) return null;
  const r = await fetch(`${url}?${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`version ${r.status}`);
  const { build } = (await r.json()) as { build?: unknown };
  return typeof build === "string" && build && build !== BUILD ? build : null;
}

/** Loads the page again. If the site still hands out the old page, this waits a minute before trying again. */
export function reloadFor(build: string): boolean {
  const m = mark();
  if (m?.build === build && Date.now() - m.at < 60_000) return false;
  try { sessionStorage.setItem(MARK, JSON.stringify({ build, at: Date.now() })); } catch { return false; }
  location.reload();
  return true;
}
/** True once, right after an update arrived. */
export function justUpdated(): boolean {
  if (!BUILD || mark()?.build !== BUILD) return false;
  sessionStorage.removeItem(MARK);
  return true;
}
