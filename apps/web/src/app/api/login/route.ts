import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, eq, linkedOrigin, newSession } from "@/lib/server";

let failures = 0, blockedUntil = 0;
export async function POST(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) return Response.json({ error: "No password is set" }, { status: 400 });
  if (Date.now() < blockedUntil) return Response.json({ error: "Too many attempts. Wait a minute and try again" }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as { password?: unknown };
  if (typeof body.password !== "string" || !eq(body.password, password)) {
    if (++failures >= 5) { failures = 0; blockedUntil = Date.now() + 60_000; }
    return Response.json({ error: "Wrong password" }, { status: 401 });
  }
  failures = 0;
  const s = newSession(password);
  if (linkedOrigin(req.headers)) return Response.json({ ok: true, token: s.value });
  (await cookies()).set(SESSION_COOKIE, s.value, { httpOnly: true, sameSite: "strict", secure: req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:", path: "/", maxAge: s.maxAge });
  return Response.json({ ok: true });
}
