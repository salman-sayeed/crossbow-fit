import { z } from "zod";
import { id, imageKey, siteLink } from "./common.ts";

/** ISO timestamp (the admin page converts its local date-time to UTC), or empty = none. */
const optionalDate = z
  .union([z.iso.datetime({ offset: true }), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? new Date(v).toISOString() : null));

/** One hero slide (create or update). */
export const heroSlideInput = z
  .object({
    desktopImageKey: imageKey,
    mobileImageKey: imageKey,
    link: siteLink,
    alt: z.string().trim().min(1, "Describe the image for screen readers").max(200),
    active: z.boolean().default(true),
    startsAt: optionalDate,
    endsAt: optionalDate,
  })
  .refine((v) => !v.startsAt || !v.endsAt || v.endsAt > v.startsAt, { path: ["endsAt"], message: "The end must be after the start" });
export type HeroSlideInput = z.infer<typeof heroSlideInput>;

/** Every slide id in the new order (the admin page sends the whole list). */
export const heroOrderInput = z.object({
  ids: z
    .array(id)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, "Each slide once"),
});
export type HeroOrderInput = z.infer<typeof heroOrderInput>;

/** "Shop by category" row: which categories show, and their order. */
export const homeCategoriesInput = z.object({
  categories: z
    .array(
      z.object({
        categoryId: id,
        showOnHome: z.boolean(),
        homeSortOrder: z.number().int().min(0).max(10_000),
      }),
    )
    .max(500)
    .refine((list) => new Set(list.map((c) => c.categoryId)).size === list.length, "Each category once"),
});
export type HomeCategoriesInput = z.infer<typeof homeCategoriesInput>;
