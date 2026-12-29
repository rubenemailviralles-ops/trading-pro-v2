/** Ids travel in the query string, so the same routes work from a server and from static files. */
export const strategyHref = (id: string, view?: string) => `/s?id=${encodeURIComponent(id)}${view ? `&view=${view}` : ""}`;
export const liveHref = (id: string) => `/live/view?id=${encodeURIComponent(id)}`;
/** True in the browser edition, which is plain files with no server behind them. */
export const STATIC = process.env.NEXT_PUBLIC_STATIC === "1";
export const REPO = "https://github.com/rubenemailviralles-ops/trading-pro-v2";
