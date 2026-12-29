/** Several deployments that share one account: one cap on open trades, one daily loss limit and, on paper, one balance. */
import type { DeploymentRow, LiveTrade } from "../db";

export interface GroupStore { deployments(): DeploymentRow[]; trades(id: string): LiveTrade[] }
export interface GroupView {
  /** Claims a place for a new trade. Claims are immediate, so two markets signalling at once can't both take the last one. */
  claim(): boolean;
  release(): void;
  equity(): number;
  todayR(now: number): number;
}
const DAY = 86_400_000, claims = new Map<string, Set<string>>();

export function groupView(db: GroupStore, d: DeploymentRow): GroupView | null {
  const g = d.group;
  if (!g) return null;
  let held = claims.get(g.id);
  if (!held) claims.set(g.id, (held = new Set()));
  const mine = held, all = () => db.deployments().filter((x) => x.group?.id === g.id);
  return {
    claim() {
      const busy = new Set([...all().filter((x) => x.state.pos || x.state.pending).map((x) => x.id), ...mine]);
      busy.delete(d.id);
      if (busy.size >= g.maxOpen) return false;
      mine.add(d.id);
      return true;
    },
    release() { mine.delete(d.id); },
    equity: () => d.startEquity + all().reduce((a, x) => a + x.state.equity - x.startEquity, 0),
    todayR: (now) => all().flatMap((x) => db.trades(x.id)).filter((t) => Math.floor(t.exitTime / DAY) === Math.floor(now / DAY)).reduce((a, t) => a + t.r, 0),
  };
}
