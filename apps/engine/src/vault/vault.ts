/**
 * Encrypts credentials at rest with AES-256-GCM. The key never touches the database, so a copied
 * database file is useless on its own. The record id is bound in as associated data, which stops
 * ciphertext being swapped between rows.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

export class Vault {
  private key: Buffer;
  constructor(master: string) {
    if (master.length < 32) throw new Error("MASTER_KEY must be at least 32 characters");
    this.key = scryptSync(master, "trading-pro/vault/v1", 32);
  }
  seal(id: string, value: unknown): string {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", this.key, iv);
    c.setAAD(Buffer.from(id));
    const data = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
    return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");
  }
  open<T>(id: string, sealed: string): T {
    const [v, iv, tag, data] = sealed.split(".");
    if (v !== "v1") throw new Error("Unknown vault format");
    const d = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64"));
    d.setAAD(Buffer.from(id)); d.setAuthTag(Buffer.from(tag, "base64"));
    try { return JSON.parse(Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8")) as T; }
    catch { throw new Error("Stored credentials can't be decrypted. MASTER_KEY has changed since they were saved"); }
  }
}
