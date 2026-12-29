/**
 * The bridge to the Android app (apps/android), which shows this same site and keeps it running with the phone
 * locked. Everything here is absent in a normal browser, so callers check `native` first.
 */
interface Shell {
  version(): number;
  /** Starts a request; the reply comes to window.__tpHttp. Only the brokers' own addresses are allowed. */
  http(id: number, request: string): void;
  /** Keeps the phone working for us while count is above zero, and shows the text in the permanent notification. */
  running(count: number, text: string): void;
  beat(): void;
  alert(title: string, body: string, urgent: boolean): void;
  /** The key that opens the broker keys, wrapped by the phone's own key store. */
  saveKey(k: string): void; readKey(): string; clearKey(): void;
  setup(): string; fix(what: string): void;
  save(name: string, mime: string, base64: string): boolean; copy(text: string): void;
}
interface Reply { id: number; status?: number; body?: string; type?: string; error?: string }
declare global { interface Window { TPNative?: Shell; __tpHttp?: (r: Reply) => void; __tpPulse?: () => void } }

export const native: Shell | null = typeof window !== "undefined" && window.TPNative ? window.TPNative : null;
export interface PhoneSetup { battery: boolean; alerts: boolean; maker: string }
export const phoneSetup = (): PhoneSetup | null => (native ? (JSON.parse(native.setup()) as PhoneSetup) : null);

let seq = 0;
const waiting = new Map<number, (r: Reply) => void>();
if (native) window.__tpHttp = (r) => { waiting.get(r.id)?.(r); waiting.delete(r.id); };

/** fetch, sent by the app instead of the page. Brokers that refuse calls from websites answer an app normally. */
export const brokerFetch: typeof fetch = !native ? (u, i) => fetch(u, i) : (input, init) => new Promise((ok, no) => {
  const id = ++seq, signal = init?.signal, headers = Object.fromEntries(new Headers(init?.headers).entries());
  const gone = () => { waiting.delete(id); no(signal!.reason as Error); };
  if (signal?.aborted) return gone();
  signal?.addEventListener("abort", gone, { once: true });
  waiting.set(id, (r) => {
    signal?.removeEventListener("abort", gone);
    if (r.error !== undefined || !r.status) no(new TypeError(r.error ?? "No connection"));
    else ok(new Response([204, 205, 304].includes(r.status) ? null : r.body, { status: r.status, headers: { "content-type": r.type ?? "" } }));
  });
  native.http(id, JSON.stringify({ url: String(input), method: init?.method ?? "GET", headers, body: init?.body == null ? null : String(init.body) }));
});

/** Hands the person a file: to the phone's Downloads folder in the app, as a normal download elsewhere. */
export async function saveFile(name: string, mime: string, text: string): Promise<boolean> {
  if (native) { let s = ""; for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return native.save(name, mime, btoa(s)); }
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}
