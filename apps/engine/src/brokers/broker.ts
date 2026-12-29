import type { Side } from "@tp/core";

/** Broker-side identifiers needed to manage an open trade. Stored with the deployment so a restart can pick it up. */
export type Ref = Record<string, string>;
export interface OpenRequest { symbol: string; side: Side; qty: number; stop: number; target: number | null; clientId: string }
export interface OpenFill { ref: Ref; price: number; qty: number }
export type TradeStatus = { open: true } | { open: false; price: number; time: number };

/**
 * One interface for every broker. The contract that matters: after `open` resolves, a protective stop
 * is resting AT THE BROKER, so the position stays protected if this machine loses power.
 */
export interface Broker {
  account(): Promise<{ equity: number; currency: string }>;
  /** Quantity that loses `riskMoney` (account currency) if price moves `stopDistance`. Rounded down to a legal size; 0 if too small. */
  size(symbol: string, riskMoney: number, stopDistance: number, price: number): Promise<number>;
  open(req: OpenRequest): Promise<OpenFill>;
  /** Looks up an order whose response was lost. */
  recover(req: OpenRequest): Promise<OpenFill | null>;
  /** Returns the updated reference, since some brokers replace the order. */
  moveStop(ref: Ref, stop: number): Promise<Ref>;
  close(ref: Ref): Promise<{ price: number }>;
  status(ref: Ref): Promise<TradeStatus>;
}
