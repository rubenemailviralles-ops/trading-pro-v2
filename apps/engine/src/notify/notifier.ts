/** Records every event, pushes it to open browsers, and forwards it to the user's channels. */
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { z } from "zod";
import type { Db, EventKind, EventRow } from "../db";
import { AppError, request, type Fetch } from "../http";
import type { Vault } from "../vault/vault";

const str = z.string().trim().min(1).max(500);
const kinds = z.array(z.enum(["opened", "closed", "stop", "warning", "error"])).min(1);
const httpsUrl = z.url().refine((u) => u.startsWith("https://"), "Use an https address");
export const channelInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("webhook"), label: str, kinds, url: httpsUrl }),
  z.object({ type: z.literal("telegram"), label: str, kinds, botToken: z.string().regex(/^\d+:[\w-]+$/, "That is not a Telegram bot token"), chatId: str }),
  z.object({ type: z.literal("email"), label: str, kinds, host: str, port: z.coerce.number().int().min(1).max(65535), user: str, pass: str, to: z.email() }),
]);
type Channel = z.infer<typeof channelInput>;
export interface ChannelInfo { id: string; type: Channel["type"]; label: string; kinds: EventKind[] }

export class Notifier {
  private listeners = new Set<(e: EventRow) => void>();
  constructor(private db: Db, private vault: Vault, private f: Fetch = fetch) {}
  subscribe(l: (e: EventRow) => void): () => void { this.listeners.add(l); return () => void this.listeners.delete(l); }

  emit(e: Omit<EventRow, "id" | "read" | "at"> & { at?: number }): EventRow {
    const row = this.db.addEvent({ ...e, at: e.at ?? Date.now() });
    for (const l of this.listeners) l(row);
    // A slow or broken channel must never hold up trading.
    for (const c of this.list()) if (c.kinds.includes(row.kind)) {
      void this.send(c.id, row).catch((x: Error) => {
        const w = this.db.addEvent({ at: Date.now(), kind: "info", title: `Notification to ${c.label} failed`, body: x.message, deploymentId: null, r: null });
        for (const l of this.listeners) l(w);
      });
    }
    return row;
  }
  list(): ChannelInfo[] { return this.db.secrets("channel").map((r) => ({ id: r.id, ...r.meta }) as unknown as ChannelInfo); }
  add(c: Channel): ChannelInfo {
    const id = randomUUID(), meta = { type: c.type, label: c.label, kinds: c.kinds };
    this.db.saveSecret(id, "channel", meta, this.vault.seal(id, c));
    return { id, ...meta };
  }
  remove(id: string) { this.db.deleteSecret(id); }
  test(id: string) { return this.send(id, { id: 0, at: Date.now(), kind: "info", title: "Test from Trading Pro", body: "This channel works.", deploymentId: null, r: null, read: false }); }

  private async send(id: string, e: EventRow): Promise<void> {
    const s = this.db.secrets("channel").find((x) => x.id === id);
    if (!s) throw new AppError("That channel no longer exists", 404);
    const c = this.vault.open<Channel>(id, s.sealed), text = `${e.title}\n${e.body}`;
    const post = (name: string, url: string, body: unknown) => request(name, url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), redirect: "error" }, this.f);
    if (c.type === "webhook") {
      const host = new URL(c.url).hostname;
      const body = /(^|\.)discord(app)?\.com$/.test(host) ? { content: text, allowed_mentions: { parse: [] } } : host === "hooks.slack.com" ? { text } : { event: e.kind, title: e.title, message: e.body, r: e.r, deploymentId: e.deploymentId, time: new Date(e.at).toISOString() };
      await post("Webhook", c.url, body);
    } else if (c.type === "telegram") await post("Telegram", `https://api.telegram.org/bot${c.botToken}/sendMessage`, { chat_id: c.chatId, text });
    else {
      const t = nodemailer.createTransport({ host: c.host, port: c.port, secure: c.port === 465, requireTLS: c.port !== 465, auth: { user: c.user, pass: c.pass }, connectionTimeout: 15_000 });
      await t.sendMail({ from: c.user, to: c.to, subject: e.title, text });
    }
  }
}
