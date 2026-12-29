import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/shell";

// Static hosts can't send headers, so the browser edition carries its content policy in the page. It may call any
// https address because the user links their own server, whose address isn't known in advance.
const csp = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; base-uri 'self'; form-action 'self'";
export const metadata: Metadata = { manifest: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/manifest.webmanifest`, title: { default: "Trading Pro", template: "%s | Trading Pro" }, appleWebApp: { capable: true, title: "Trading Pro", statusBarStyle: "black-translucent" }, description: "Write, replay, measure and run trading strategies." };
export const viewport: Viewport = { themeColor: "#171c24", colorScheme: "dark", width: "device-width", initialScale: 1, viewportFit: "cover" };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en">{process.env.NEXT_PUBLIC_STATIC === "1" && <head><meta httpEquiv="Content-Security-Policy" content={csp} /></head>}<body><Providers>{children}</Providers></body></html>;
}
