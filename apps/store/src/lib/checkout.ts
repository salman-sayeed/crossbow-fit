// Customer-facing messages for checkout API errors (orders, coupon).
import type { CouponCheck, OrderProblemLine } from "@crossbow/core/db/store";
import { formatMoney } from "@crossbow/core/utils/money";

export function couponMessage(check: Extract<CouponCheck, { ok: false }>, currency: string): string {
  switch (check.reason) {
    case "not_found":
      return "This coupon code isn't valid.";
    case "not_started":
      return "This coupon isn't active yet.";
    case "expired":
      return "This coupon has expired.";
    case "used_up":
      return "This coupon has been fully used.";
    case "min_subtotal":
      return `This coupon needs a subtotal of at least ${formatMoney(check.minSubtotal ?? 0, currency)}.`;
  }
}

/** "Retro Polo (Size M) is sold out. Oxford Shirt (Size L): only 2 left." */
export function stockMessage(lines: readonly OrderProblemLine[]): string {
  return lines
    .map((l) => {
      const name = l.name ? `${l.name}${l.size ? ` (Size ${l.size})` : ""}` : "An item in your bag";
      return l.available > 0 ? `${name}: only ${l.available} left.` : `${name} is sold out.`;
    })
    .join(" ") + " Please update your bag.";
}
