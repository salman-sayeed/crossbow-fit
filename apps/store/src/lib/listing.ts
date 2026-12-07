// Listing pages (/men/all, /men/t-shirts, /accessories/caps, …): read the URL
// query, load one page of products, and build the links the page needs.
// /men, /women, … themselves are landing pages of category cards
// (components/SectionLanding.astro); the full listing is /<section>/all.
// Called from the page frontmatter so it can answer 404 or redirect before
// anything is rendered. All filters live in the URL, so every state is a link.

import { type Audience, PRODUCT_SORTS, type ProductSort, SECTION_ALL_SLUG, type Section, type StockFilter } from "@crossbow/core/constants";
import {
  type Collection,
  type ListingCategory,
  type ListingSort,
  type ProductListing,
  collectionListingInput,
  listProducts,
} from "@crossbow/core/db/store";
import { type ListingQuery, parseListingQuery } from "@crossbow/core/schema";

export interface ListingSection {
  /** "shop" = every section (/shop). */
  id: Section | "shop";
  /** "/men" (the landing page) */
  basePath: string;
  /** "Men" */
  label: string;
  /** Heading and sidebar link of the full listing: "All men". */
  allLabel: string;
  /** Unset for accessories and shop: not an audience. */
  audience?: Audience;
}

export const SECTION_CONFIG: Record<Section, ListingSection & { id: Section }> = {
  men: { id: "men", basePath: "/men", label: "Men", allLabel: "All men", audience: "men" },
  women: { id: "women", basePath: "/women", label: "Women", allLabel: "All women", audience: "women" },
  unisex: { id: "unisex", basePath: "/unisex", label: "Unisex", allLabel: "All unisex", audience: "unisex" },
  accessories: { id: "accessories", basePath: "/accessories", label: "Accessories", allLabel: "All accessories" },
};

/** /shop: every active product, /shop/<category> for one category (home page links). */
export const SHOP_SECTION: ListingSection = { id: "shop", basePath: "/shop", label: "Shop", allLabel: "All products" };

/** /men/all; /shop is itself the full listing. */
export const allPath = (section: ListingSection) => (section.id === "shop" ? section.basePath : `${section.basePath}/${SECTION_ALL_SLUG}`);

/** Query keys of the listing. A landing page that gets them is an old /men?… link: send it to /men/all. */
const LISTING_KEYS = ["min", "max", "stock", "sale", "sort", "page"];
export const hasListingQuery = (url: URL) => LISTING_KEYS.some((k) => url.searchParams.has(k));

/** The URL query as a listing page uses it: sort may be "featured" on a manual collection. */
export type ViewQuery = Omit<ListingQuery, "sort"> & { sort: ListingSort };

export interface ListingView {
  section: ListingSection;
  query: ViewQuery;
  /** Sort menu, in order. */
  sortOptions: ListingSort[];
  /** Sort with no ?sort= (left out of links). */
  defaultSort: ListingSort;
  /** /collections/<slug>: cover, name and description instead of the section heading. */
  collection?: Collection;
  listing: ProductListing;
  /** The category this page is about (from the route); null on /<section>/all. */
  category: ListingCategory | null;
  /** Filter sidebar "Category" group: "All men" + categories with products here. */
  categoryLinks: { label: string; href: string; current: boolean }[];
  /** This page's path, without query. */
  path: string;
  filtersActive: boolean;
  /** Build a link to this page with some query values changed (defaults are left out of the URL). */
  href(changes: Partial<ViewQuery>): string;
}

export type ListingResult = { kind: "not_found" } | { kind: "redirect"; to: string } | { kind: "ok"; view: ListingView };

function buildHref(path: string, q: ViewQuery, defaultSort: ListingSort = "newest"): string {
  const p = new URLSearchParams();
  if (q.min !== undefined) p.set("min", String(q.min));
  if (q.max !== undefined) p.set("max", String(q.max));
  if (q.stock !== "all") p.set("stock", q.stock);
  if (q.sale) p.set("sale", "1");
  if (q.sort !== defaultSort) p.set("sort", q.sort);
  if (q.page > 1) p.set("page", String(q.page));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

/** @param categorySlug a category slug, or "all" for the whole section. */
export async function loadListing(db: D1Database, url: URL, section: ListingSection, categorySlug: string): Promise<ListingResult> {
  const query = parseListingQuery(url.searchParams);
  const wantsAll = categorySlug === SECTION_ALL_SLUG;
  const listing = await listProducts(db, {
    audience: section.audience,
    onlySection: section.id === "accessories" ? section.id : undefined,
    categorySlug: wantsAll ? undefined : categorySlug,
    minPrice: query.min,
    maxPrice: query.max,
    stock: query.stock,
    onSale: query.sale,
    sort: query.sort,
    page: query.page,
    includeCategories: true,
  });

  const categories = listing.categories ?? [];
  // Only categories that have products in this section exist here.
  const category = wantsAll ? null : (categories.find((c) => c.slug === categorySlug) ?? null);
  if (!wantsAll && !category) return { kind: "not_found" };

  const path = category ? `${section.basePath}/${category.slug}` : allPath(section);
  const href = (changes: Partial<ViewQuery>) => buildHref(path, { ...query, ...changes });

  // Past the last page (old link, filters changed): go to the last one.
  if (query.page > 1 && listing.items.length === 0 && listing.total > 0) {
    return { kind: "redirect", to: href({ page: listing.pageCount }) };
  }

  // Category links keep sort and availability; price and page start over (other range).
  const linkTo = (p: string) => buildHref(p, { min: undefined, max: undefined, stock: query.stock, sale: query.sale, sort: query.sort, page: 1 });
  const categoryLinks = [
    { label: section.allLabel, href: linkTo(allPath(section)), current: !category },
    ...categories.map((c) => ({
      label: c.name,
      href: linkTo(`${section.basePath}/${c.slug}`),
      current: c.slug === category?.slug,
    })),
  ];

  return {
    kind: "ok",
    view: {
      section,
      query,
      sortOptions: [...PRODUCT_SORTS],
      defaultSort: "newest",
      listing,
      category,
      categoryLinks,
      path,
      filtersActive: query.min !== undefined || query.max !== undefined || query.stock !== "all" || query.sale,
      href,
    },
  };
}

/**
 * /collections/<slug>: the listing of one live collection (the page answers 404
 * otherwise). Its own order ("featured") or sort mode is the default sort.
 */
export async function loadCollectionListing(db: D1Database, url: URL, collection: Collection): Promise<ListingResult> {
  const parsed = parseListingQuery(url.searchParams);
  const manual = collection.source === "manual";
  const defaultSort: ListingSort = collection.sortMode === "manual" ? (manual ? "featured" : "newest") : collection.sortMode;
  const raw = url.searchParams.get("sort");
  const sort: ListingSort = raw === "featured" && manual ? "featured" : (PRODUCT_SORTS as readonly string[]).includes(raw ?? "") ? (raw as ProductSort) : defaultSort;
  const query: ViewQuery = { ...parsed, sort };
  const listing = await listProducts(db, {
    ...collectionListingInput(collection),
    minPrice: query.min,
    maxPrice: query.max,
    stock: query.stock,
    onSale: query.sale,
    sort,
    page: query.page,
  });
  const path = `/collections/${collection.slug}`;
  const href = (changes: Partial<ViewQuery>) => buildHref(path, { ...query, ...changes }, defaultSort);
  if (query.page > 1 && listing.items.length === 0 && listing.total > 0) return { kind: "redirect", to: href({ page: listing.pageCount }) };
  return {
    kind: "ok",
    view: {
      section: { id: "shop", basePath: path, label: collection.name, allLabel: collection.name },
      query,
      sortOptions: manual ? ["featured", ...PRODUCT_SORTS] : [...PRODUCT_SORTS],
      defaultSort,
      collection,
      listing,
      category: null,
      categoryLinks: [],
      path,
      filtersActive: query.min !== undefined || query.max !== undefined || query.stock !== "all" || query.sale,
      href,
    },
  };
}

export const SORT_LABELS: Record<ListingSort, string> = {
  featured: "Featured",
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
