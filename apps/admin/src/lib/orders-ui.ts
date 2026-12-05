// Server-side labels and colours for order pages (no db code).
import type { OrderStatus, PaymentMethod, PaymentStatus, RiskLevel } from "@crossbow/core/constants";

export const STATUS_LABEL: Record<OrderStatus, string> = {
  placed: "Placed", confirmed: "Confirmed", packed: "Packed", shipped: "Shipped",
  delivered: "Delivered", cancelled: "Cancelled", unreachable: "Unreachable", returned: "Returned",
};
// Pill tones (.pill-* in global.css).
export const STATUS_CLASS: Record<OrderStatus, string> = {
  placed: "pill-dot pill-blue", confirmed: "pill-dot pill-indigo", packed: "pill-dot pill-amber", shipped: "pill-dot pill-violet",
  delivered: "pill-dot pill-green", cancelled: "pill-dot pill-gray", unreachable: "pill-dot pill-orange", returned: "pill-dot pill-brown",
};
export const METHOD_LABEL: Record<PaymentMethod, string> = { cod: "COD", bkash: "bKash", nagad: "Nagad" };
export const PAY_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Unpaid", pending_verification: "To verify", verified: "Verified", rejected: "Rejected", refunded: "Refunded",
};
export const PAY_STATUS_CLASS: Record<PaymentStatus, string> = {
  unpaid: "pill-outline", pending_verification: "pill-amber", verified: "pill-green", rejected: "pill-red", refunded: "pill-gray",
};
export const PROBLEM_STATUSES = ["cancelled", "unreachable", "returned"] as const satisfies readonly OrderStatus[];

const DHAKA = { timeZone: "Asia/Dhaka" } as const;
export const fmtDate = (iso: string) => new Date(iso).toLocaleString("en-GB", { ...DHAKA, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { ...DHAKA, day: "2-digit", month: "short", year: "numeric" });

export const ZONE_LABEL: Record<string, string> = { inside_dhaka: "Inside Dhaka", dhaka_suburb: "Dhaka suburb", outside_dhaka: "Outside Dhaka" };
export const CANCEL_REASON_LABEL: Record<string, string> = {
  mistake: "Ordered by mistake", wrong_item: "Wrong item/size", found_cheaper: "Found cheaper", too_slow: "Taking too long", other: "Other",
};

// ---- phone check (couriers/risk.ts) ----
export const RISK_LABEL: Record<RiskLevel, string> = { green: "Good", yellow: "Mixed", red: "Risky", new: "New", unavailable: "Unavailable" };
export const RISK_CLASS: Record<RiskLevel, string> = {
  green: "border-ok text-ok", yellow: "border-warn text-warn", red: "border-accent bg-accent text-bg", new: "border-line text-muted", unavailable: "border-line text-muted",
};
