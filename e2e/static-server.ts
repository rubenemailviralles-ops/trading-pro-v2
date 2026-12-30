/** Serves the browser edition the way GitHub Pages does: plain files under a sub-path, 404.html for the rest. */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
const root = join(import.meta.dirname, "../apps/web/.next-static"), base = "/trading-pro-v2";
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain", ".json": "application/json", ".webmanifest": "application/manifest+json" };
createServer(async (req, res) => {
  const path = new URL(req.url!, "http://x").pathname, rel = normalize(path.slice(base.length) || "/");
  if (path.startsWith(`${base}/`)) for (const f of rel.endsWith("/") ? [`${rel}index.html`] : [rel]) try { const b = await readFile(join(root, f)); res.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream" }); return res.end(b); } catch { /* fall through */ }
  res.writeHead(404, { "content-type": "text/html" }); res.end(await readFile(join(root, "404.html")));
}).listen(4400, "127.0.0.1");
