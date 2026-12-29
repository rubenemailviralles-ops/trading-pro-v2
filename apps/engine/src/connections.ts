import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "./db";
import { CtraderHub, type CtraderAccountInfo, type CtraderApp, type CtraderGrant, type CtraderUrls } from "./brokers/ctrader-link";
import { AppError } from "./http";
import type { Vault } from "./vault/vault";

const s = z.string().trim().min(1).max(500);
export const connectionInput = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("oanda"), env: z.enum(["practice", "live"]), label: s, token: s, accountId: s }),
  z.object({ provider: z.literal("alpaca"), env: z.enum(["practice", "live"]), label: s, keyId: s, secret: s }),
  z.object({ provider: z.literal("binance"), env: z.enum(["practice", "live"]), label: s, keyId: s, secret: s }),
  z.object({ provider: z.literal("bybit"), env: z.enum(["practice", "live"]), label: s, keyId: s, secret: s }),
  z.object({ provider: z.literal("ctrader"), env: z.enum(["practice", "live"]), label: s, accountId: z.string().regex(/^\d{1,15}$/), grantId: z.uuid(), login: s }),
]);
export type Connection = z.infer<typeof connectionInput> & { id: string };
/** What the browser is allowed to know: enough to recognise a key, never enough to use it. */
export interface ConnectionInfo { id: string; provider: Connection["provider"]; env: "practice" | "live"; label: string; hint: string }

const CTRADER: CtraderUrls = { demo: "wss://demo.ctraderapi.com:5036", live: "wss://live.ctraderapi.com:5036", token: "https://openapi.ctrader.com/apps/token" };
export class Connections {
  readonly ctrader: CtraderHub;
  constructor(private db: Db, private vault: Vault, urls: CtraderUrls = CTRADER) {
    this.ctrader = new CtraderHub({
      app: () => { const r = this.secret<CtraderApp>("ctrader-app", "ctrader-app"); if (!r) throw new AppError("Enter your cTrader application's client ID and secret under Connections first"); return r; },
      grant: (id) => { const r = this.secret<CtraderGrant>("ctrader-grant", id); if (!r) throw new AppError("Sign in to cTrader again under Connections"); return r; },
      saveGrant: (id, g) => this.db.saveSecret(id, "ctrader-grant", {}, this.vault.seal(id, g)),
    }, urls);
  }
  private secret<T>(kind: string, id: string): T | null { const r = this.db.secrets(kind).find((x) => x.id === id); return r ? this.vault.open<T>(id, r.sealed) : null; }
  /** The client ID can be shown again. The secret can't. */
  ctraderApp(): { clientId: string } | null { const m = this.db.secrets("ctrader-app")[0]?.meta; return m ? { clientId: m.clientId } : null; }
  setCtraderApp(a: CtraderApp) { this.db.saveSecret("ctrader-app", "ctrader-app", { clientId: a.clientId }, this.vault.seal("ctrader-app", a)); this.ctrader.reset(); }
  removeCtraderApp() { this.db.deleteSecret("ctrader-app"); this.ctrader.reset(); }
  /** Finishes a sign-in. Accounts already connected move to the new one, which is how an expired sign-in is repaired. */
  async ctraderSignIn(code: string, redirect: string): Promise<{ grantId: string; accounts: (CtraderAccountInfo & { connected: boolean })[] }> {
    const g = await this.ctrader.exchange(code, redirect), accounts = await this.ctrader.accounts(g.accessToken), grantId = randomUUID();
    this.db.saveSecret(grantId, "ctrader-grant", {}, this.vault.seal(grantId, g));
    const known = new Set<string>();
    for (const c of this.list().filter((x) => x.provider === "ctrader")) {
      const full = this.get(c.id);
      if (full.provider !== "ctrader" || !accounts.some((a) => String(a.accountId) === full.accountId)) continue;
      known.add(full.accountId);
      const { id, ...rest } = full, next = { ...rest, grantId };
      this.db.saveSecret(id, "connection", this.meta(next), this.vault.seal(id, next));
    }
    this.tidy(grantId);
    return { grantId, accounts: accounts.map((a) => ({ ...a, connected: known.has(String(a.accountId)) })) };
  }
  /** Deletes sign-ins no connection uses, except the one in progress. */
  private tidy(keep?: string) {
    const used = new Set(this.list().filter((c) => c.provider === "ctrader").map((c) => { const x = this.get(c.id); return x.provider === "ctrader" ? x.grantId : ""; }));
    for (const g of this.db.secrets("ctrader-grant")) if (g.id !== keep && !used.has(g.id)) this.db.deleteSecret(g.id);
  }
  /** cTrader's own list decides whether an account is a demo. What the browser says is not trusted. */
  async ctraderAccount(grantId: string, accountId: string): Promise<CtraderAccountInfo> {
    const a = (await this.ctrader.accounts(await this.ctrader.token(grantId))).find((x) => String(x.accountId) === accountId);
    if (!a) throw new AppError("That cTrader account is not part of this sign-in");
    return a;
  }
  list(): ConnectionInfo[] { return this.db.secrets("connection").map((r) => ({ id: r.id, ...r.meta }) as unknown as ConnectionInfo); }
  get(id: string): Connection {
    const r = this.db.secrets("connection").find((x) => x.id === id);
    if (!r) throw new AppError("That connection no longer exists", 404);
    return { ...this.vault.open<Connection>(id, r.sealed), id };
  }
  /** First connection for a provider, for market data. Practice keys are preferred. */
  forData(provider: string): Connection | null {
    const all = this.list().filter((c) => c.provider === provider).sort((a, b) => (a.env === "practice" ? -1 : 1) - (b.env === "practice" ? -1 : 1));
    return all[0] ? this.get(all[0].id) : null;
  }
  add(input: z.infer<typeof connectionInput>): ConnectionInfo {
    const id = randomUUID();
    const meta = this.meta(input);
    this.db.saveSecret(id, "connection", meta, this.vault.seal(id, input));
    return { id, ...meta };
  }
  private meta(input: z.infer<typeof connectionInput>) {
    const key = input.provider === "ctrader" ? input.login : input.provider === "oanda" ? input.accountId : input.keyId;
    return { provider: input.provider, env: input.env, label: input.label, hint: input.provider === "ctrader" ? `account ${key}` : `ends in ${key.slice(-4)}` };
  }
  remove(id: string) { this.db.deleteSecret(id); this.tidy(); }
}
