"use client";
/** Links the browser edition to your own server. Without a link, the engine inside the page is used. */
import { useEffect, useState } from "react";
import { STATIC } from "./links";

export interface ServerLink { url: string; /** Sign-in token, valid for a week. Null once it has expired. */ token: string | null }
const KEY = "tp-server";
export function serverLink(): ServerLink | null {
  if (!STATIC || typeof window === "undefined") return null;
  try { return JSON.parse(localStorage.getItem(KEY) ?? "null") as ServerLink | null; } catch { return null; }
}
export const saveLink = (l: ServerLink | null) => (l ? localStorage.setItem(KEY, JSON.stringify(l)) : localStorage.removeItem(KEY));
/** True when there is no server at all behind the app. Settles after mounting, so prerendered pages still match. */
export function useStandalone(): boolean {
  const [alone, set] = useState(STATIC);
  useEffect(() => set(STATIC && !serverLink()), []);
  return alone;
}
export function cleanAddress(raw: string): string {
  let u: URL;
  try { u = new URL(/^https?:\/\//.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { throw new Error("That isn't a web address. It looks like https://203-0-113-7.sslip.io"); }
  if (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(u.hostname)) throw new Error("The address must start with https, otherwise your password and keys would travel unprotected");
  return u.origin;
}
export async function signIn(address: string, password: string): Promise<ServerLink> {
  const url = cleanAddress(address);
  let r: Response;
  try { r = await fetch(`${url}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }), signal: AbortSignal.timeout(15_000) }); }
  catch { throw new Error("No answer from that address. Check it, and that the server is running"); }
  const b = (await r.json().catch(() => null)) as { token?: string; error?: string } | null;
  if (!r.ok || !b?.token) throw new Error(b?.error ?? "That address answered, but it isn't a Trading Pro server that accepts this app");
  return { url, token: b.token };
}
