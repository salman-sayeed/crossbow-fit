// Collections + navigation helpers for admin pages (server) and their scripts (browser). No db or zod.
import type { CollectionStatus, NavHighlight } from "@crossbow/core/navigation";

export const COLLECTION_STATUS_CLASS: Record<CollectionStatus, string> = {
  live: "pill-green pill-dot",
  scheduled: "pill-blue pill-dot",
  ended: "pill-gray",
  hidden: "pill-outline",
};

export const SORT_MODE_LABEL = {
  manual: "Your order",
  newest: "Newest first",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
} as const;

export const HIGHLIGHT_LABEL: Record<NavHighlight, string> = {
  none: "None",
  red: "Red text",
  badge_new: "NEW badge",
  badge_sale: "SALE badge",
};

/** "Now → no end" style range in Dhaka days. */
export function dateRange(startsAt: string | null, endsAt: string | null, fmt: (iso: string) => string): string {
  if (!startsAt && !endsAt) return "Always";
  return `${startsAt ? fmt(startsAt) : "Now"} → ${endsAt ? fmt(endsAt) : "no end"}`;
}

export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
