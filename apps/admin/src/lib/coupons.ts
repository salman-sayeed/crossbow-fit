// Coupon helpers shared by the admin coupon pages (server) and the form script (browser). No db or zod.
import { formatMoney } from "@crossbow/core/utils/money";

export const COUPON_STATUS_CLASS = {
  active: "border-ink text-ink",
  scheduled: "border-line text-ink",
  expired: "border-line text-muted",
  disabled: "border-line bg-canvas text-muted",
} as const;

const DHAKA_MS = 6 * 60 * 60 * 1000; // Dhaka is UTC+6, no DST

/** ISO (UTC) → value for <input type="datetime-local"> in Dhaka time. */
export const isoToDhakaInput = (iso: string | null) => (iso ? new Date(Date.parse(iso) + DHAKA_MS).toISOString().slice(0, 16) : "");
/** <input type="datetime-local"> value (Dhaka time) → ISO (UTC), or null. */
export const dhakaInputToIso = (v: string) => (v ? new Date(`${v}:00+06:00`).toISOString() : null);

/** "10% off, max ৳200, on orders over ৳1,000" */
export function couponSummary(
  c: { type: string; value: number; maxDiscount: number | null; minSubtotal: number },
  currency: string,
): string {
  const parts = [c.type === "percent" ? `${c.value}% off` : `${formatMoney(c.value, currency)} off`];
  if (c.type === "percent" && c.maxDiscount) parts.push(`max ${formatMoney(c.maxDiscount, currency)}`);
  if (c.minSubtotal > 0) parts.push(`on orders over ${formatMoney(c.minSubtotal, currency)}`);
  return parts.join(", ");
}
