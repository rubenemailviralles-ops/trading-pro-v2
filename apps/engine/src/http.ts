/** Outbound HTTP with timeouts and readable errors. */
export class AppError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 403 | 404 | 409 | 502 = 400) { super(message); }
}
/** The request may or may not have reached the other side, so an order could exist. */
export class UncertainError extends AppError { constructor(message: string) { super(message, 502); } }

export type Fetch = typeof fetch;

export async function request<T>(name: string, url: string, init: RequestInit = {}, f: Fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await f(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new UncertainError(`${name} could not be reached (${(e as Error).name === "TimeoutError" ? "timed out" : "connection failed"})`);
  }
  const text = await res.text();
  let body: unknown;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { message: text.slice(0, 200) }; }
  if (!res.ok) {
    const b = body as Record<string, unknown>;
    const msg = String(b.msg ?? b.message ?? b.errorMessage ?? (b.error as { message?: string })?.message ?? res.statusText);
    if (res.status >= 500) throw new UncertainError(`${name}: ${msg} (${res.status})`);
    const hint = res.status === 401 || res.status === 403 ? ". Check the key, its permissions and the environment" : "";
    throw Object.assign(new AppError(`${name}: ${msg}${hint}`, 502), { upstream: res.status, code: b.code });
  }
  return body as T;
}
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Decimal string rounded to a step such as 0.001, without floating point tails. */
export function toStep(x: number, step: number, mode: "round" | "floor" = "round"): string {
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const k = x / step;
  return ((mode === "floor" ? Math.floor(k + 1e-9) : Math.round(k)) * step).toFixed(d);
}
