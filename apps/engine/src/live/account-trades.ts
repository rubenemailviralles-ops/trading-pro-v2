/** Everything open at the connected brokers, with who opened it: a strategy here, the cTrader robot, or someone else. */
import type { Broker, OpenTrade } from "../brokers/broker";
import type { DeploymentRow } from "../db";
import { AppError } from "../http";

export interface AccountTrades { connectionId: string; label: string; env: "practice" | "live"; error: string | null; trades: (OpenTrade & { deploymentId: string | null; by: string | null })[] }
type Conn = { id: string; label: string; env: "practice" | "live" };
const holds = (d: DeploymentRow, id: string) => d.state.ref?.id?.split(",").includes(id) ?? false;

export function accountTrades(conns: Conn[], broker: (id: string) => Broker, deployments: () => DeploymentRow[]): Promise<AccountTrades[]> {
  return Promise.all(conns.map(async (c): Promise<AccountTrades | null> => {
    const base = { connectionId: c.id, label: c.label, env: c.env };
    try {
      // Better to leave an account out than to say it has no open trades when nobody looked.
      const b = broker(c.id); if (!b.openTrades) return null;
      const open = await b.openTrades(), mine = deployments().filter((d) => d.connectionId === c.id);
      return { ...base, error: null, trades: open.map((t) => { const d = mine.find((x) => holds(x, t.id)) ?? mine.find((x) => t.label.startsWith(`tp-${x.id.slice(0, 12)}-`)); return { ...t, deploymentId: d?.id ?? null, by: d?.name ?? (t.label && !/^tp-/.test(t.label) ? t.label.slice(0, 40) : null) }; }) };
    } catch (e) { return { ...base, error: (e as Error).message, trades: [] }; }
  })).then((all) => all.filter((x) => x !== null));
}
/** Closes a trade opened outside this app. One a strategy here is managing is closed through that strategy, so its records stay right. */
export async function closeAccountTrade(broker: Broker, connectionId: string, id: string, deployments: DeploymentRow[]): Promise<void> {
  const d = deployments.find((x) => x.connectionId === connectionId && x.status !== "stopped" && holds(x, id));
  if (d) throw new AppError(`${d.name} is managing this trade. Close it from that strategy's page`, 409);
  const t = (await broker.openTrades?.())?.find((x) => x.id === id);
  if (!t) throw new AppError("That trade is no longer open", 404);
  await broker.close({ id, symbol: t.symbol });
}
