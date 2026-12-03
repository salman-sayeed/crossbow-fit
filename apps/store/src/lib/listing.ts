// Category pages (/men, /men/t-shirts, /accessories, …): read the URL query,
// load one page of products, and build the links the page needs.
// Called from the page frontmatter so it can answer 404 or redirect before
// anything is rendered. All filters live in the URL, so every state is a link.

import type { Audience, ProductSort, StockFilter } from "@crossbow/core/constants";
import { type ListingCategory, type ProductListing, listProducts } from "@crossbow/core/db/store";
import { type ListingQuery, parseListingQuery } from "@crossbow/core/schema";

export interface ListingSection {
  /** "/men" */
  basePath: string;
  /** "Men" */
  label: string;
  audience?: Audience;
  /** /accessories is one category on its own: no chips, no sub-routes. */
  fixedCategory?: string;
}

export interface ListingView {
  section: ListingSection;
  query: ListingQuery;
  listing: ProductListing;
  /** The category this page is about (from the route), if any. */
  category: ListingCategory | null;
  /** Chips: "All" + categories with products in this audience. */
  chips: { label: string; href: string; current: boolean }[];
  /** This page's path, without query. */
  path: string;
  filtersActive: boolean;
  /** Build a link to this page with some query values changed (defaults are left out of the URL). */
  href(changes: Partial<ListingQuery>): string;
}

export type ListingResult = { kind: "not_found" } | { kind: "redirect"; to: string } | { kind: "ok"; view: ListingView };

function buildHref(path: string, q: ListingQuery): string {
  const p = new URLSearchParams();
  if (q.min !== undefined) p.set("min", String(q.min));
  if (q.max !== undefined) p.set("max", String(q.max));
  if (q.stock !== "all") p.set("stock", q.stock);
  if (q.sort !== "newest") p.set("sort", q.sort);
  if (q.page > 1) p.set("page", String(q.page));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

export async function loadListing(
  db: D1Database,
  url: URL,
  section: ListingSection,
  categorySlug?: string,
): Promise<ListingResult> {
  const query = parseListingQuery(url.searchParams);
  const slug = section.fixedCategory ?? categorySlug;
  const listing = await listProducts(db, {
    audience: section.audience,
    categorySlug: slug,
    minPrice: query.min,
    maxPrice: query.max,
    stock: query.stock,
    sort: query.sort,
    page: query.page,
    includeCategories: !section.fixedCategory,
  });

  const categories = listing.categories ?? [];
  // /men/<slug>: only categories that have products for this audience exist here.
  const category = categorySlug ? (categories.find((c) => c.slug === categorySlug) ?? null) : null;
  if (categorySlug && !category) return { kind: "not_found" };

  const path = category ? `${section.basePath}/${category.slug}` : section.basePath;
  const href = (changes: Partial<ListingQuery>) => buildHref(path, { ...query, ...changes });

  // Past the last page (old link, filters changed): go to the last one.
  if (query.page > 1 && listing.items.length === 0 && listing.total > 0) {
    return { kind: "redirect", to: href({ page: listing.pageCount }) };
  }

  // Chips keep sort and availability; price and page start over (other range).
  const chipHref = (p: string) => buildHref(p, { min: undefined, max: undefined, stock: query.stock, sort: query.sort, page: 1 });
  const chips = section.fixedCategory
    ? []
    : [
        { label: "All", href: chipHref(section.basePath), current: !category },
        ...categories.map((c) => ({
          label: c.name,
          href: chipHref(`${section.basePath}/${c.slug}`),
          current: c.slug === category?.slug,
        })),
      ];

  return {
    kind: "ok",
    view: {
      section,
      query,
      listing,
      category,
      chips,
      path,
      filtersActive: query.min !== undefined || query.max !== undefined || query.stock !== "all",
      href,
    },
  };
}

export const SORT_LABELS: Record<ProductSort, string> = {
  newest: "Newest",
  popular: "Popular",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
  name_asc: "Name: A–Z",
  name_desc: "Name: Z–A",
};

export const STOCK_LABELS: Record<Exclude<StockFilter, "all">, string> = {
  in: "In stock",
  out: "Out of stock",
};

/** Page numbers with gaps: [1, "…", 4, 5, 6, "…", 12]. */
export function pageList(page: number, count: number): (number | "…")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const set = new Set([1, count, page - 1, page, page + 1].filter((n) => n >= 1 && n <= count));
  const sorted = [...set].sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1]! > 1) out.push("…");
    out.push(n);
  });
  return out;
}
