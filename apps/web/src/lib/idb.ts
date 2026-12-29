/** Imported CSV files stay in this browser; they can be large and are nobody else's business. */
import type { BarSeries } from "@tp/core";
const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("trading-pro", 3);
  r.onupgradeneeded = () => { for (const n of ["csv", "photos", "bars"]) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>, name = "csv"): Promise<T> {
  const db = await open();
  return new Promise((ok, no) => { const r = f(db.transaction(name, mode).objectStore(name)); r.onsuccess = () => { ok(r.result); db.close(); }; r.onerror = () => no(r.error); });
}
export const csvStore = {
  put: (name: string, s: BarSeries) => tx("readwrite", (o) => o.put(s, name)),
  get: (name: string) => tx<BarSeries | undefined>("readonly", (o) => o.get(name)),
  names: () => tx<IDBValidKey[]>("readonly", (o) => o.getAllKeys()).then((k) => k.map(String)),
};
/** Finished stretches of downloaded history. */
export const barStore = {
  put: (key: string, a: Float64Array) => tx("readwrite", (o) => o.put(a, key), "bars"),
  get: (key: string) => tx<Float64Array | undefined>("readonly", (o) => o.get(key), "bars"),
};
export interface Photo { id: string; name: string; /** JPEG as a data URL. */ data: string }
/** Chart photos, kept per strategy on this device. */
export const photoStore = {
  get: (strategy: string) => tx<Photo[] | undefined>("readonly", (o) => o.get(strategy), "photos").then((p) => p ?? []),
  put: (strategy: string, p: Photo[]) => tx("readwrite", (o) => (p.length ? o.put(p, strategy) : o.delete(strategy)) as IDBRequest<unknown>, "photos"),
};
