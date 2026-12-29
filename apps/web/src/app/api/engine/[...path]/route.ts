import type { NextRequest } from "next/server";
import { ENGINE_URL, engineToken, linkedOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Forwards to the engine and adds its token here on the server, so the browser never holds it. */
async function forward(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.map(encodeURIComponent).join("/");
  if (path.startsWith("hooks")) return Response.json({ error: "Not found" }, { status: 404 });
  if (req.method !== "GET") {
    // Other websites can't press buttons here: the page must be this one, or a linked app the proxy has already checked.
    const origin = req.headers.get("origin");
    if (!linkedOrigin(req.headers) && (!origin || new URL(origin).host !== req.headers.get("host"))) return Response.json({ error: "Blocked a request from another site" }, { status: 403 });
  }
  const token = engineToken();
  const down = () => Response.json({ error: "The engine isn't running. Start it with: npm run dev" }, { status: 503 });
  if (!token) return down();
  let r: Response;
  try {
    r = await fetch(`${ENGINE_URL}/${path}${req.nextUrl.search}`, {
      method: req.method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: req.method === "GET" || req.method === "DELETE" ? undefined : await req.text(), cache: "no-store", signal: req.signal,
    });
  } catch { return down(); }
  return new Response(r.body, { status: r.status, headers: { "content-type": r.headers.get("content-type") ?? "application/json", "cache-control": "no-store, no-transform" } });
}
export { forward as GET, forward as POST, forward as PUT, forward as DELETE };
