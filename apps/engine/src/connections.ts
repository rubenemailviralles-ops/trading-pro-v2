import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "./db";
import { AppError } from "./http";
import type { Vault } from "./vault/vault";

const s = z.string().trim().min(1).max(500);
export const connectionInput = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("oanda"), env: z.enum(["practice", "live"]), label: s, token: s, accountId: s }),
  z.object({ provider: z.literal("alpaca"), env: z.enum(["practice", "live"]), label: s, keyId: s, secret: s }),
  z.object({ provider: z.literal("binance"), env: z.enum(["practice", "live"]), label: s, keyId: s, secret: s }),
]);
export type Connection = z.infer<typeof connectionInput> & { id: string };
/** What the browser is allowed to know: enough to recognise a key, never enough to use it. */
export interface ConnectionInfo { id: string; provider: Connection["provider"]; env: "practice" | "live"; label: string; hint: string }

export class Connections {
  constructor(private db: Db, private vault: Vault) {}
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
    const key = input.provider === "oanda" ? input.accountId : input.keyId;
    const meta = { provider: input.provider, env: input.env, label: input.label, hint: `ends in ${key.slice(-4)}` };
    this.db.saveSecret(id, "connection", meta, this.vault.seal(id, input));
    return { id, ...meta };
  }
  remove(id: string) { this.db.deleteSecret(id); }
}
