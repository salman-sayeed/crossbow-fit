import { z } from "zod";
import { AUDIENCES, DEFAULT_CURRENCY, PRODUCT_SORTS, PRODUCT_STATUSES, STOCK_FILTERS } from "../constants.ts";
import { amount, currency, id, richText, slug } from "./common.ts";

export const productImage = z.object({
  key: z.string().trim().min(1).max(300), // R2 object key (R2 comes later)
  alt: z.string().trim().max(200).default(""),
});

export const variantInput = z.object({
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .min(1)
    .max(40)
    .regex(/^[A-Z0-9][A-Z0-9-]*$/, "SKU: letters, numbers and dashes"),
  size: z.string().trim().max(20).default(""),
  color: z.string().trim().max(30).default(""),
  stock: z.number().int().min(0).max(100_000),
  /** finance.view only (routes drop it for others). Left out = keep; null = use the product's cost. */
  costPrice: amount.nullable().optional(),
});

export const productInput = z
  .object({
    slug,
    name: z.string().trim().min(1).max(120),
    description: richText(5_000).default(""),
    fabricCare: richText(2_000).default(""),
    /** Products with the same groupKey are colour siblings (each colour is its own product). */
    groupKey: slug.max(60).nullable().default(null),
    colorName: z.string().trim().min(1).max(30).nullable().default(null),
    colorHex: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^#[0-9A-F]{6}$/, "Colour: #RRGGBB")
      .nullable()
      .default(null),
    audience: z.enum(AUDIENCES),
    categoryId: id,
    price: amount.min(1),
    compareAtPrice: amount.nullable().default(null),
    /** finance.view only (routes drop it for others). Left out = keep; null = not known. */
    costPrice: amount.nullable().optional(),
    currency: currency.default(DEFAULT_CURRENCY),
    images: z.array(productImage).max(12).default([]),
    variants: z.array(variantInput).min(1).max(50),
    status: z.enum(PRODUCT_STATUSES).default("draft"),
    featured: z.boolean().default(false),
    // Left out = keep the current value (forms that don't show it can't reset it).
    isHot: z.boolean().optional(),
    /** Left out = keep; null = no size chart. */
    sizeChartId: id.nullable().optional(),
    metaTitle: z.string().trim().max(70).nullish().transform((v) => v || null),
    metaDescription: z.string().trim().max(170).nullish().transform((v) => v || null),
  })
  .superRefine((p, ctx) => {
    if (p.compareAtPrice !== null && p.compareAtPrice <= p.price) {
      ctx.addIssue({ code: "custom", path: ["compareAtPrice"], message: "Must be higher than price" });
    }
    const skus = new Set<string>();
    p.variants.forEach((v, i) => {
      if (skus.has(v.sku)) ctx.addIssue({ code: "custom", path: ["variants", i, "sku"], message: "Duplicate SKU" });
      skus.add(v.sku);
    });
  });
export type ProductInput = z.infer<typeof productInput>;

/** Drop cost fields from a product save by someone without finance.view, so they keep their saved values. */
export function withoutCost(input: ProductInput): ProductInput {
  return { ...input, costPrice: undefined, variants: input.variants.map((v) => ({ ...v, costPrice: undefined })) };
}
export type VariantInput = z.infer<typeof variantInput>;

/**
 * Listing filters from the URL query (?min=&max=&stock=&sale=&sort=&page=).
 * Never fails: a bad or missing value falls back to its default, so a mangled
 * link still shows a page.
 */
const queryInt = (max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.coerce.number().int().min(0).max(max).optional(),
  ).catch(undefined);

export const listingQuery = z.object({
  min: queryInt(10_000_000),
  max: queryInt(10_000_000),
  stock: z.enum(STOCK_FILTERS).catch("all"),
  sort: z.enum(PRODUCT_SORTS).catch("newest"),
  page: z.coerce.number().int().min(1).max(1_000).catch(1),
  /** ?sale=1: only discounted products. */
  sale: z.preprocess((v) => v === "1", z.boolean()).catch(false),
});
export type ListingQuery = z.infer<typeof listingQuery>;

/**
 * listingQuery from URLSearchParams. Availability is two checkboxes, so
 * ?stock=in&stock=out (both ticked) means the same as none: "all".
 */
export function parseListingQuery(params: URLSearchParams): ListingQuery {
  const get = (k: string) => params.get(k) ?? undefined;
  const stock = [...new Set(params.getAll("stock"))];
  return listingQuery.parse({
    min: get("min"),
    max: get("max"),
    stock: stock.length === 1 ? stock[0] : "all",
    sort: get("sort"),
    page: get("page"),
    sale: get("sale"),
  });
}

// ---- admin ----

/** Stock edits (stock.edit): each line says what the admin saw, so a confirm that changed it meanwhile isn't overwritten. */
export const stockUpdateInput = z.object({
  lines: z
    .array(z.object({ variantId: id, from: z.number().int().min(0), to: z.number().int().min(0).max(100_000) }))
    .min(1)
    .max(50),
  /** Movement reason: a plain edit, or a correction (count mistake, damaged item…). */
  reason: z.enum(["manual_edit", "correction"]).optional(),
  note: z.string().trim().max(200).optional(),
});
export type StockUpdateInput = z.infer<typeof stockUpdateInput>;

/** "Restock" quick action (stock.edit): add pieces to one or more sizes. */
export const restockInput = z.object({
  lines: z.array(z.object({ variantId: id, qty: z.number().int().min(1).max(10_000) })).min(1).max(50),
  note: z.string().trim().max(200).default(""),
});
export type RestockInput = z.infer<typeof restockInput>;

export const adminProductQuery = z.object({
  q: z.string().trim().max(60).catch(""),
  audience: z.enum(AUDIENCES).optional().catch(undefined),
  categoryId: z.coerce.number().int().positive().optional().catch(undefined),
  status: z.enum(PRODUCT_STATUSES).optional().catch(undefined),
  /** low = has a size at or below the low-stock level (sold-out sizes included). */
  stock: z.enum(["in", "out", "low"]).optional().catch(undefined),
  cursor: z.coerce.number().int().positive().optional().catch(undefined),
});
export type AdminProductQuery = z.infer<typeof adminProductQuery>;

/** Permanently delete a product (sysadmin): the typed name confirms it. */
export const deleteProductInput = z.object({ confirmName: z.string().trim().min(1).max(200) });
export type DeleteProductInput = z.infer<typeof deleteProductInput>;
