/** HMAC-SHA256 as lowercase hex. Web Crypto, so the same code signs on a server and on a phone. */
const keys = new Map<string, Promise<CryptoKey>>();
export async function hmacHex(secret: string, text: string): Promise<string> {
  let k = keys.get(secret);
  if (!k) keys.set(secret, (k = crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])));
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", await k, new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
}
