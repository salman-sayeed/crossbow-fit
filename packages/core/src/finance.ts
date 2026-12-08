// Profit rules (finance.view). Pure: the order page and the reports use the same numbers.
import type { OrderStatus } from "./constants.ts";

/** confirmed → shipped: stock is taken but the money is not in yet (shown as expected). */
const OPEN: readonly OrderStatus[] = ["confirmed", "packed", "shipped"];

export interface ProfitInput {
  status: OrderStatus;
  /** Items revenue before discount (order subtotal). */
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  /** Sum of unit_cost × qty; lines without a cost count 0 (see costMissing). */
  itemsCost: number;
  courierFee: number | null;
  codFee: number | null;
  /** The items went back to stock (cancel, or returned before delivery). */
  restocked: boolean;
}

export type ProfitKind = "sale" | "open" | "loss" | "none";

export interface ProfitBreakdown {
  kind: ProfitKind;
  itemsRevenue: number;
  discount: number;
  deliveryCharge: number;
  itemsCost: number;
  courierFees: number;
  profit: number;
}

/**
 * profit = items revenue − discount − items cost − courier fees + delivery charge collected.
 * - delivered: a sale. confirmed/packed/shipped: the same sum, "open" (expected).
 * - returned/cancelled: no revenue; the items cost counts only if it didn't go back to
 *   stock (delivered → returned doesn't restock); courier fees always count (a loss).
 * - placed/unreachable: nothing yet.
 */
export function orderProfit(o: ProfitInput): ProfitBreakdown {
  const courierFees = (o.courierFee ?? 0) + (o.codFee ?? 0);
  if (o.status === "delivered" || OPEN.includes(o.status)) {
    const profit = o.subtotal - o.discount - o.itemsCost - courierFees + o.deliveryCharge;
    return {
      kind: o.status === "delivered" ? "sale" : "open",
      itemsRevenue: o.subtotal, discount: o.discount, deliveryCharge: o.deliveryCharge, itemsCost: o.itemsCost, courierFees, profit,
    };
  }
  if (o.status === "returned" || o.status === "cancelled") {
    const itemsCost = o.restocked ? 0 : o.itemsCost;
    const profit = 0 - itemsCost - courierFees;
    return { kind: profit < 0 ? "loss" : "none", itemsRevenue: 0, discount: 0, deliveryCharge: 0, itemsCost, courierFees, profit };
  }
  return { kind: "none", itemsRevenue: 0, discount: 0, deliveryCharge: 0, itemsCost: 0, courierFees: 0, profit: 0 };
}

/** Margin % of a price at a cost, one decimal; null when either is unknown or the price is 0. */
export function marginPct(price: number, cost: number | null | undefined): number | null {
  if (cost == null || !price) return null;
  return Math.round(((price - cost) / price) * 1000) / 10;
}
