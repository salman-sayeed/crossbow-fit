// Header menu (nav_items) and collections: shared rules with no db or zod, so
// the store, the admin pages and the admin browser scripts can all use them.

import { SECTIONS, type Section } from "./constants.ts";

export const NAV_LINK_TYPES = ["section", "category", "collection", "page", "custom"] as const;
export type NavLinkType = (typeof NAV_LINK_TYPES)[number];

export const NAV_HIGHLIGHTS = ["none", "red", "badge_new", "badge_sale"] as const;
export type NavHighlight = (typeof NAV_HIGHLIGHTS)[number];

export const NAV_LABEL_MAX = 16;
/** More visible desktop items than this may not fit beside the logo. */
export const NAV_DESKTOP_FIT = 6;

/** Fixed store pages a menu item can point to. */
export const NAV_PAGES = {
  home: { label: "Home", href: "/" },
  shop: { label: "All products", href: "/shop" },
  sale: { label: "On sale", href: "/shop?sale=1" },
  about: { label: "About", href: "/about" },
  contact: { label: "Contact", href: "/contact" },
  faq: { label: "FAQ", href: "/faq" },
  track: { label: "Track order", href: "/track" },
  policies: { label: "Terms & Conditions", href: "/policies" },
} as const;
export type NavPage = keyof typeof NAV_PAGES;
export const NAV_PAGE_KEYS = Object.keys(NAV_PAGES) as NavPage[];

export const SECTION_LABELS: Record<Section, string> = { men: "Men", women: "Women", unisex: "Unisex", accessories: "Accessories" };

/** Custom links: a path on our site or an https:// address. */
export const isCustomNavUrl = (v: string) => /^\/(?![\/\\])\S*$/.test(v) || /^https:\/\/[^\s/]+\.\S*$/.test(v);

/** Where a menu item goes. Category/collection need their slug looked up (null = gone → hide the item). */
export function navHref(type: NavLinkType, target: string, slug?: string | null): string | null {
  switch (type) {
    case "section":
      return (SECTIONS as readonly string[]).includes(target) ? `/${target}` : null;
    case "category":
      return slug ? `/shop/${slug}` : null;
    case "collection":
      return slug ? `/collections/${slug}` : null;
    case "page":
      return NAV_PAGES[target as NavPage]?.href ?? null;
    case "custom":
      return isCustomNavUrl(target) ? target : null;
  }
}

/** Inside [startsAt, endsAt) (either may be missing). ISO strings compare as text. */
export function inWindow(startsAt: string | null, endsAt: string | null, now: Date = new Date()): boolean {
  const t = now.toISOString();
  return (!startsAt || startsAt <= t) && (!endsAt || endsAt > t);
}

/**
 * Which hrefs are the current page. A link with a query (/shop?sale=1) is current
 * when the path matches and every one of its query values is in the URL; it then
 * wins over the plain path (/shop). Plain paths also cover their sub-pages
 * (/men → /men/all), except "/" (home only). External links never are.
 */
export function currentNavHrefs(hrefs: readonly string[], url: URL): Set<string> {
  const out = new Set<string>();
  const withQuery = new Set<string>();
  for (const href of hrefs) {
    if (!href.startsWith("/")) continue;
    const u = new URL(href, url.origin);
    if (u.search) {
      if (u.pathname === url.pathname && [...u.searchParams].every(([k, v]) => url.searchParams.getAll(k).includes(v))) {
        out.add(href);
        withQuery.add(u.pathname);
      }
    } else if (u.pathname === "/" ? url.pathname === "/" : url.pathname === u.pathname || url.pathname.startsWith(`${u.pathname}/`)) {
      out.add(href);
    }
  }
  for (const href of [...out]) if (!href.includes("?") && withQuery.has(href)) out.delete(href);
  return out;
}

// ---- collections ----

export const COLLECTION_SORT_MODES = ["manual", "newest", "price_asc", "price_desc"] as const;
export type CollectionSortMode = (typeof COLLECTION_SORT_MODES)[number];
export const COLLECTION_STATUSES = ["live", "scheduled", "ended", "hidden"] as const;
export type CollectionStatus = (typeof COLLECTION_STATUSES)[number];
/** Most products in a manual collection. */
export const MAX_COLLECTION_PRODUCTS = 200;

/** hidden = switched off; scheduled = not started; ended = past its end; live = shown. */
export function collectionStatus(c: { active: boolean; startsAt: string | null; endsAt: string | null }, now: Date = new Date()): CollectionStatus {
  if (!c.active) return "hidden";
  const t = now.toISOString();
  if (c.startsAt && c.startsAt > t) return "scheduled";
  if (c.endsAt && c.endsAt <= t) return "ended";
  return "live";
}
