// Admin → New order: shared route checks and error messages (server only).
import type { Admin, ManualOrderResult, ManualQuoteResult } from "@crossbow/core/db/admin";
import { error } from "@crossbow/core/http";
import { can } from "@crossbow/core/permissions";
import { formatMoney } from "@crossbow/core/utils/money";

/** Price and delivery overrides need orders.edit (checked on the server, the form only hides them). */
export function overrideRefused(admin: Admin, input: { items: { unitPrice?: number }[]; deliveryCharge?: number }): Response | null {
  const overrides = input.deliveryCharge !== undefined || input.items.some((i) => i.unitPrice !== undefined);
  return overrides && !can(admin, "orders.edit") ? error(403, "forbidden", "Changing prices or the delivery charge needs the orders.edit permission.") : null;
}

const COUPON: Record<string, string> = {
  not_found: "This coupon code isn't valid.",
  not_started: "This coupon isn't active yet.",
  expired: "This coupon has expired.",
  used_up: "This coupon has been fully used.",
};

/** A failed quote/create as an HTTP error, with `fields` / `lines` the form can show. */
export function manualOrderError(r: Extract<ManualOrderResult | ManualQuoteResult, { ok: false }>): Response {
  switch (r.error) {
    case "unavailable":
    case "insufficient_stock": {
      const msg = (r.lines ?? [])
        .map((l) => `${l.name ?? l.sku}${l.size ? ` (${l.size})` : ""}: ${l.available > 0 ? `only ${l.available} left` : "sold out or not on sale"}`)
        .join(". ");
      return error(409, r.error, msg || "Not enough stock.", { lines: r.lines ?? [] });
    }
    case "coupon_invalid": {
      const c = r.coupon && !r.coupon.ok ? r.coupon : null;
      const msg = c?.reason === "min_subtotal" ? `This coupon needs a subtotal of at least ${formatMoney(c.minSubtotal ?? 0, "BDT")}.` : (COUPON[c?.reason ?? ""] ?? "This coupon can't be used.");
      return error(409, "coupon_invalid", msg, { fields: { couponCode: msg } });
    }
    case "zone_required":
      return error(400, "zone_required", "Choose Dhaka city or outside the city.", { fields: { "address.zone": "Choose Dhaka city or outside the city." } });
    case "amount_exceeds_total":
      return error(400, "amount_exceeds_total", "The amount received is more than the total.", { fields: { "payment.amountPaid": "More than the total" } });
    case "duplicate_trx":
      return error(409, "duplicate_trx", "This TrxID is already used on another order.", { fields: { "payment.trxId": "Already used on another order" } });
    case "blocked":
      return error(403, "blocked", "This phone number is blocked (Customers → Blocked numbers). Unblock it first to take the order.");
  }
}
