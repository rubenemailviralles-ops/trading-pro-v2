/**
 * Broker keys on this device, for trading straight from the app. They are encrypted with a key made from the
 * person's PIN, which is never stored, so a copy of this browser's storage is not enough to use them. While the
 * app is unlocked they are held in memory only, and locking or closing the app forgets them. The Android app
 * keeps the unlocking key in the phone's own key store, so it can go on trading after a restart in the night.
 */
import { native } from "../native";
import type { CtraderApp, CtraderGrant } from "@tp/engine/ctrader";

export type PhoneConnection = { id: string; env: "practice" | "live"; label: string } & ({ provider: "oanda"; token: string; accountId: string } | { provider: "ctrader"; accountId: string; grantId: string; login: string } | { provider: "alpaca" | "binance" | "bybit"; keyId: string; secret: string });
export interface PhoneConnectionInfo { id: string; provider: PhoneConnection["provider"]; env: "practice" | "live"; label: string; hint: string }
interface Secrets { connections: Record<string, PhoneConnection>; app: CtraderApp | null; grants: Record<string, CtraderGrant> }
interface Stored { v: 1; salt: string; iv: string; data: string; list: PhoneConnectionInfo[] }

const NAME = "tp:keys", ROUNDS = 600_000;
const b64 = (a: Uint8Array) => btoa(String.fromCharCode(...a)), raw = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const stored = (): Stored | null => { try { return JSON.parse(localStorage.getItem(NAME) ?? "null") as Stored | null; } catch { return null; } };
const nothing = (): Secrets => ({ connections: {}, app: null, grants: {} });

export class PhoneKeys {
  private key: CryptoKey | null = null;
  private salt = "";
  private open: Secrets = nothing();
  private writing: Promise<void> = Promise.resolve();

  state(): "none" | "locked" | "open" { return this.key ? "open" : stored() ? "locked" : "none"; }
  /** Names and account endings only, readable while locked. */
  list(): PhoneConnectionInfo[] { return stored()?.list ?? []; }
  private async derive(pin: string, salt: string): Promise<CryptoKey> {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: raw(salt), iterations: ROUNDS }, base, { name: "AES-GCM", length: 256 }, !!native, ["encrypt", "decrypt"]);
  }
  /** The first PIN sets it. After that the same one is needed. */
  async unlock(pin: string): Promise<void> {
    const s = stored();
    if (!s) {
      if (pin.length < 6) throw new Error("Use at least 6 characters");
      this.salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      this.key = await this.derive(pin, this.salt); this.open = nothing();
      await this.save(); await this.remember();
      return;
    }
    await this.use(await this.derive(pin, s.salt), s); await this.remember();
  }
  private async remember(): Promise<void> { if (native && this.key) native.saveKey(b64(new Uint8Array(await crypto.subtle.exportKey("raw", this.key)))); }
  /** After a restart in the Android app: opens the keys without asking, unless the person locked them. */
  async resume(): Promise<void> {
    const s = stored(), k = native?.readKey();
    if (this.key || !s || !k) return;
    try { await this.use(await crypto.subtle.importKey("raw", raw(k), "AES-GCM", true, ["encrypt", "decrypt"]), s); } catch { native!.clearKey(); }
  }
  private async use(key: CryptoKey, s: Stored): Promise<void> {
    let text: ArrayBuffer;
    try { text = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw(s.iv), additionalData: raw(s.salt) }, key, raw(s.data)); } catch { throw new Error("Wrong PIN"); }
    this.open = JSON.parse(new TextDecoder().decode(text)) as Secrets; this.key = key; this.salt = s.salt;
  }
  lock(): void { this.key = null; this.open = nothing(); native?.clearKey(); }
  /** For a forgotten PIN. The keys can't be recovered, only removed. */
  wipe(): void { this.lock(); localStorage.removeItem(NAME); }
  private must(): Secrets { if (!this.key) throw new Error("Enter your PIN first"); return this.open; }
  /** One write at a time, so a renewed sign-in can never be overwritten by an older copy. */
  private save(): Promise<void> {
    const run = async () => {
      const key = this.key; if (!key) return;
      const iv = crypto.getRandomValues(new Uint8Array(12)), data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: raw(this.salt) }, key, new TextEncoder().encode(JSON.stringify(this.open)));
      const list = Object.values(this.open.connections).map((c): PhoneConnectionInfo => ({ id: c.id, provider: c.provider, env: c.env, label: c.label, hint: c.provider === "ctrader" ? `account ${c.login}` : `ends in ${(c.provider === "oanda" ? c.accountId : c.keyId).slice(-4)}` }));
      localStorage.setItem(NAME, JSON.stringify({ v: 1, salt: this.salt, iv: b64(iv), data: b64(new Uint8Array(data)), list } satisfies Stored));
    };
    return (this.writing = this.writing.then(run, run));
  }
  get(id: string): PhoneConnection { const c = this.must().connections[id]; if (!c) throw new Error("That connection no longer exists"); return c; }
  /** Practice before real money, for prices in a backtest. */
  first(provider: string): PhoneConnection | null { return this.key ? (Object.values(this.open.connections).filter((c) => c.provider === provider).sort((a, b) => (a.env === "practice" ? 0 : 1) - (b.env === "practice" ? 0 : 1))[0] ?? null) : null; }
  async add(c: PhoneConnection): Promise<PhoneConnectionInfo> { this.must().connections[c.id] = c; await this.save(); return this.list().find((x) => x.id === c.id)!; }
  async remove(id: string): Promise<void> {
    const s = this.must(); delete s.connections[id];
    const used = new Set(Object.values(s.connections).map((c) => (c.provider === "ctrader" ? c.grantId : "")));
    for (const g of Object.keys(s.grants)) if (!used.has(g)) delete s.grants[g];
    await this.save();
  }
  app(): CtraderApp | null { return this.must().app; }
  async setApp(a: CtraderApp): Promise<void> { this.must().app = a; await this.save(); }
  grant(id: string): CtraderGrant { const g = this.must().grants[id]; if (!g) throw new Error("Connect cTrader again under Connections"); return g; }
  async saveGrant(id: string, g: CtraderGrant): Promise<void> { this.must().grants[id] = g; await this.save(); }
  /** Accounts already connected move onto a new sign-in, which is how an expired one is repaired. */
  async moveTo(grantId: string, accounts: string[]): Promise<Set<string>> {
    const s = this.must(), moved = new Set<string>();
    for (const c of Object.values(s.connections)) if (c.provider === "ctrader" && accounts.includes(c.accountId)) { c.grantId = grantId; moved.add(c.accountId); }
    await this.save(); return moved;
  }
}
