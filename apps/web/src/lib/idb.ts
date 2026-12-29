/** Imported CSV files stay in this browser; they can be large and are nobody else's business. */
import type { BarSeries } from "@tp/core";
const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("trading-pro", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("csv");
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((ok, no) => { const r = f(db.transaction("csv", mode).objectStore("csv")); r.onsuccess = () => { ok(r.result); db.close(); }; r.onerror = () => no(r.error); });
}
export const csvStore = {
  put: (name: string, s: BarSeries) => tx("readwrite", (o) => o.put(s, name)),
  get: (name: string) => tx<BarSeries | undefined>("readonly", (o) => o.get(name)),
  names: () => tx<IDBValidKey[]>("readonly", (o) => o.getAllKeys()).then((k) => k.map(String)),
};
