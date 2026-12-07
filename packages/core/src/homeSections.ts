// Home page builder (home_sections): shared rules with no db or zod, so the
// store, the admin pages and the admin browser scripts can all use them.

export const HOME_SECTION_TYPES = [
  "hero",
  "category_row",
  "new_arrivals",
  "best_selling",
  "product_section",
  "banner_full",
  "banner_split",
  "text_band",
] as const;
export type HomeSectionType = (typeof HOME_SECTION_TYPES)[number];

/** One row each, created by migration 0028: hide only, never deleted (a trigger refuses it). */
export const BUILTIN_HOME_SECTION_TYPES = ["hero", "category_row", "new_arrivals", "best_selling"] as const;
export type BuiltinHomeSectionType = (typeof BUILTIN_HOME_SECTION_TYPES)[number];
export const CUSTOM_HOME_SECTION_TYPES = ["product_section", "banner_full", "banner_split", "text_band"] as const;
export type CustomHomeSectionType = (typeof CUSTOM_HOME_SECTION_TYPES)[number];

export const isBuiltinHomeSection = (t: string): t is BuiltinHomeSectionType => (BUILTIN_HOME_SECTION_TYPES as readonly string[]).includes(t);

/** Most sections in total (also a trigger in migration 0028). */
export const MAX_HOME_SECTIONS = 12;

/** Product grid columns per width: ≥1280 / ≥1024 / ≥768 use the desktop rows, phones the phone rows. */
export const HOME_GRID_COLUMNS = { xl: 5, lg: 4, md: 3, phone: 2 } as const;
export const HOME_ROWS = { desktop: { min: 1, max: 3, default: 2 }, phone: { min: 1, max: 4, default: 3 } } as const;

/** Products to read for a section: enough for the widest breakpoint and for phones. */
export function homeItemsNeeded(rows: { desktopRows: number; phoneRows: number }): number {
  return Math.max(rows.desktopRows * HOME_GRID_COLUMNS.xl, rows.phoneRows * HOME_GRID_COLUMNS.phone);
}

/** "Desktop: 2 rows ≈ 10 products · Phone: 3 rows = 6 products" (desktop varies from 3 to 5 columns). */
export function homeRowsSummary(rows: { desktopRows: number; phoneRows: number }): string {
  const d = rows.desktopRows;
  const p = rows.phoneRows;
  const s = (n: number) => (n === 1 ? "" : "s");
  return `Desktop: ${d} row${s(d)} ≈ ${d * HOME_GRID_COLUMNS.xl} products · Phone: ${p} row${s(p)} = ${p * HOME_GRID_COLUMNS.phone} products`;
}

/** Custom product section: where its products come from. */
export const HOME_PRODUCT_SOURCES = ["collection", "filter", "on_sale"] as const;
export type HomeProductSource = (typeof HOME_PRODUCT_SOURCES)[number];
/** "featured" = a manual collection's own order; "discount" = biggest % off first. */
export const HOME_PRODUCT_SORTS = ["featured", "newest", "popular", "price_asc", "price_desc", "discount"] as const;
export type HomeProductSort = (typeof HOME_PRODUCT_SORTS)[number];

export const HOME_SECTION_LABELS: Record<HomeSectionType, string> = {
  hero: "Hero",
  category_row: "Shop by category",
  new_arrivals: "New arrivals",
  best_selling: "Best selling",
  product_section: "Product section",
  banner_full: "Full-width banner",
  banner_split: "Split banner",
  text_band: "Text band",
};

/** Recommended image sizes (the uploader crops to these ratios). */
export const HOME_BANNER_SIZES = {
  fullDesktop: "1920×640",
  fullMobile: "1080×1350",
  splitDesktop: "960×640",
  splitMobile: "1080×1350",
} as const;
