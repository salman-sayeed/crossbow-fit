// All money is whole taka (integers) with a separate currency field.
// Never hardcode the currency symbol in logic: use formatMoney for display.

import type { DeliveryZone } from "../constants.ts";

export interface DeliveryChargeTable {
  insideDhaka: number;
  outsideDhaka: number;
}

export interface LineItem {
  unitPrice: number;
  qty: number;
}

/** Throws unless `n` is a whole, non-negative amount. */
export function assertAmount(n: number, label = "amount"): number {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`${label} must be a whole, non-negative number, got ${n}`);
  }
  return n;
}

export function calcSubtotal(items: readonly LineItem[]): number {
  let sum = 0;
  for (const item of items) {
    assertAmount(item.unitPrice, "unitPrice");
    if (!Number.isSafeInteger(item.qty) || item.qty < 1) {
      throw new RangeError(`qty must be a whole number >= 1, got ${item.qty}`);
    }
    sum += item.unitPrice * item.qty;
  }
  return assertAmount(sum, "subtotal");
}

export function calcDeliveryCharge(zone: DeliveryZone, table: DeliveryChargeTable): number {
  const charge = zone === "inside_dhaka" ? table.insideDhaka : table.outsideDhaka;
  return assertAmount(charge, "deliveryCharge");
}

/** total = subtotal + delivery − discount. Discount can't make the total negative. */
export function calcTotal(parts: { subtotal: number; deliveryCharge: number; discount?: number }): number {
  const subtotal = assertAmount(parts.subtotal, "subtotal");
  const delivery = assertAmount(parts.deliveryCharge, "deliveryCharge");
  const discount = assertAmount(parts.discount ?? 0, "discount");
  if (discount > subtotal + delivery) throw new RangeError("discount is larger than the order");
  return subtotal + delivery - discount;
}

/** Amount the courier collects: total − amountPaid. Always calculated, never typed in. */
export function calcCodAmount(total: number, amountPaid: number): number {
  assertAmount(total, "total");
  assertAmount(amountPaid, "amountPaid");
  if (amountPaid > total) throw new RangeError("amountPaid is larger than total");
  return total - amountPaid;
}

/**
 * Display only: formatMoney(1450, "BDT") -> "৳1,450". Whole units, no decimals,
 * the currency's own narrow symbol (from Intl, so nothing is hardcoded here).
 */
export function formatMoney(amount: number, currency: string, locale = "en-BD"): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(amount);
}

/** Whole percent off, e.g. 1450 instead of 1990 -> 27. 0 when not discounted. */
export function discountPercent(price: number, compareAtPrice: number | null | undefined): number {
  if (!compareAtPrice || compareAtPrice <= price) return 0;
  return Math.round(((compareAtPrice - price) / compareAtPrice) * 100);
}
