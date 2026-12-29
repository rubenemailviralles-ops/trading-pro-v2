/** Ids travel in the query string, so the same routes work from a server and from static files. */
export const strategyHref = (id: string, view?: string) => `/s?id=${encodeURIComponent(id)}${view ? `&view=${view}` : ""}`;
export const liveHref = (id: string) => `/live/view?id=${encodeURIComponent(id)}`;
/** True in the browser edition, which is plain files with no server behind them. */
export const STATIC = process.env.NEXT_PUBLIC_STATIC === "1";
export const REPO = "https://github.com/rubenemailviralles-ops/trading-pro-v2";
/** The Android app, built from apps/android. It loads this site, so it only needs replacing when the shell itself changes. */
export const APK = `${REPO}/releases/latest/download/Trading-Pro.apk`;
/** Built from apps/ctrader-bot when the site is published. A server copy of the app uses the same file. */
export const ROBOT = `${STATIC ? (process.env.NEXT_PUBLIC_BASE_PATH ?? "") : "https://rubenemailviralles-ops.github.io/trading-pro-v2"}/Trading-Pro.algo`;
