import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, linkedOrigin, validSession } from "./lib/server";

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * This app can place orders, so it is closed by default. Without APP_PASSWORD it answers only on this
 * machine, which also defeats DNS-rebinding pages. With a password it can be reached remotely, after sign-in.
 */
export function proxy(req: NextRequest) {
  const password = process.env.APP_PASSWORD, path = req.nextUrl.pathname;
  if (!password) {
    if (LOCAL.test(req.headers.get("host") ?? "")) return NextResponse.next();
    return new NextResponse("Set APP_PASSWORD in .env to use Trading Pro from another device.", { status: 403 });
  }
  // The app on GitHub Pages signs in with a token instead of a cookie, and only listed sites get this far.
  const linked = path.startsWith("/api/") ? linkedOrigin(req.headers) : null;
  if (linked) {
    const headers = { "access-control-allow-origin": linked, vary: "Origin", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, PUT, DELETE", "access-control-max-age": "7200" };
    if (req.method === "OPTIONS") return new NextResponse(null, { status: 204, headers });
    if (path === "/api/login" || validSession(req.headers.get("authorization")?.replace(/^Bearer /, ""), password)) return NextResponse.next({ headers });
    return NextResponse.json({ error: "Your session has ended. Sign in again" }, { status: 401, headers });
  }
  // cTrader sends people back here from its own site, and a strict cookie does not travel with that. The page holds nothing; its requests are checked.
  if (path === "/ctrader" || path === "/login" || path === "/api/login" || validSession(req.cookies.get(SESSION_COOKIE)?.value, password)) return NextResponse.next();
  if (path.startsWith("/api/")) return NextResponse.json({ error: "Your session has ended. Sign in again" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon|icon|apple-icon|manifest).*)"] };
