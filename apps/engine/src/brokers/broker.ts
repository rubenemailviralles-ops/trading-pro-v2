import type { Side } from "@tp/core";

/** Broker-side identifiers needed to manage an open trade. Stored with the deployment so a restart can pick it up. */
export type Ref = Record<string, string>;
export interface OpenRequest { symbol: string; side: Side; qty: number; stop: number; target: number | null; clientId: string }
export interface OpenFill { ref: Ref; price: number; qty: number }
export interface LegRequest { kind: "take" | "add"; side: Side; qty: number; stop: number; target: number | null; clientId: string; /** Quantity held before this order. */ before: number }
/** qty is 0 when the amount is smaller than the broker trades. price is null when it could not be found out. */
export interface LegFillResult { ref: Ref; price: number | null; qty: number }
export type TradeStatus = { open: true } | { open: false; price: number; time: number };

/** Any trade open on the account, whoever opened it. */
export interface OpenTrade { id: string; symbol: string; side: Side; units: number; price: number; stop: number | null; target: number | null; pnl: number; /** What the opener wrote on it, if anything. */ label: string }

/**
 * One interface for every broker. The contract that matters: after `open` resolves, a protective stop
 * is resting AT THE BROKER, so the position stays protected if this machine loses power.
 */
export interface Broker {
  /** Equity counts open trades; balance does not. */
  account(): Promise<{ equity: number; currency: string; balance?: number }>;
  /** Commission per side in basis points, as this account really pays it. null when the broker doesn't say. */
  fee?(symbol: string): Promise<number | null>;
  /** Account currency per unit of the currency the symbol is priced in. Left out when they are the same. */
  rate?(symbol: string): Promise<number>;
  /** Quantity that loses `riskMoney` (account currency) if price moves `stopDistance`. Rounded down to a legal size; 0 if too small. */
  size(symbol: string, riskMoney: number, stopDistance: number, price: number): Promise<number>;
  open(req: OpenRequest): Promise<OpenFill>;
  /** Looks up an order whose response was lost. */
  recover(req: OpenRequest): Promise<OpenFill | null>;
  /** Returns the updated reference, since some brokers replace the order. */
  moveStop(ref: Ref, stop: number): Promise<Ref>;
  /**
   * Takes part of the trade off, or adds to it. Afterwards the resting stop covers exactly what is held.
   * null means this broker can't do it. If an add can't be protected it is undone before the error is thrown.
   */
  leg: ((ref: Ref, req: LegRequest) => Promise<LegFillResult>) | null;
  /** Looks up a partial or add whose response was lost. null when it never happened. */
  recoverLeg: ((ref: Ref, req: LegRequest) => Promise<LegFillResult | null>) | null;
  close(ref: Ref): Promise<{ price: number }>;
  /** Run once when a key is added: refuses keys that can do too much or too little. The note is shown to the person. */
  checkKey?(): Promise<{ note: string }>;
  openTrades?(): Promise<OpenTrade[]>;
  status(ref: Ref): Promise<TradeStatus>;
}
