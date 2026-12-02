import { z } from "zod";
import { AUDIENCES, DEFAULT_CURRENCY, PRODUCT_STATUSES } from "../constants.ts";
import { amount, currency, id, slug } from "./common.ts";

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
});

export const productInput = z
  .object({
    slug,
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(5_000).default(""),
    audience: z.enum(AUDIENCES),
    categoryId: id,
    price: amount.min(1),
    compareAtPrice: amount.nullable().default(null),
    currency: currency.default(DEFAULT_CURRENCY),
    images: z.array(productImage).max(12).default([]),
    variants: z.array(variantInput).min(1).max(50),
    status: z.enum(PRODUCT_STATUSES).default("draft"),
    featured: z.boolean().default(false),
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
export type VariantInput = z.infer<typeof variantInput>;
