import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { NextConfig } from "next";

// One .env at the repository root serves both the engine and the web app.
const root = resolve(process.cwd(), "../..");
for (const f of [".env.local", ".env"]) if (existsSync(join(root, f))) process.loadEnvFile(join(root, f));

const dev = process.env.NODE_ENV !== "production";
const csp = [
  "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data:", "worker-src 'self' blob:", `connect-src 'self'${dev ? " ws:" : ""}`,
  "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'",
].join("; ");

/**
 * Browser edition for static hosting such as GitHub Pages. API routes and the sign-in proxy are .ts files,
 * so building only .tsx leaves them out.
 */
const isStatic = process.env.NEXT_PUBLIC_STATIC === "1", basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export default {
  ...(isStatic && { output: "export" as const, basePath, trailingSlash: true, pageExtensions: ["tsx"], distDir: ".next-static" }),
  transpilePackages: ["@tp/core", "@tp/engine"],
  turbopack: { root },
  poweredByHeader: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  ...(!isStatic && { async headers() {
    return [{ source: "/:path*", headers: [
      { key: "Content-Security-Policy", value: csp }, { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Frame-Options", value: "DENY" },
    ] }];
  } }),
} satisfies NextConfig;
