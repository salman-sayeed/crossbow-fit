import { z } from "zod";
import { MAX_SECTION_CARDS, SECTIONS, SECTION_ALL_SLUG } from "../constants.ts";
import { id, imageKey, slug } from "./common.ts";

export const categoryInput = z.object({
  id: id.optional(), // present = update
  name: z.string().trim().min(1).max(60),
  slug: slug.refine((s) => s !== SECTION_ALL_SLUG, `"${SECTION_ALL_SLUG}" is reserved (it's the full listing, /men/all)`),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  active: z.boolean().default(true),
  /** Home page row image. Left out = keep; null or "" = none (fall back, db/categoryImage.ts). */
  homeImageKey: z.union([imageKey, z.literal(""), z.null()]).transform((v) => v || null).optional(),
});
export type CategoryInput = z.infer<typeof categoryInput>;

/**
 * The whole card list of one landing page, in display order. Saving replaces
 * the list: that's how cards are added, removed and reordered.
 */
export const sectionCardsInput = z
  .object({
    section: z.enum(SECTIONS),
    cards: z
      .array(
        z.object({
          categoryId: id,
          // Image key (R2 later; /images/<key> now). Empty = newest product photo.
          imageKey: z
            .string()
            .trim()
            .max(300)
            .regex(/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/, "Letters, numbers, dots, dashes and slashes only")
            .nullish()
            .or(z.literal(""))
            .transform((v) => v || null),
        }),
      )
      .max(MAX_SECTION_CARDS),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<number>();
    v.cards.forEach((c, i) => {
      if (seen.has(c.categoryId)) ctx.addIssue({ code: "custom", path: ["cards", i, "categoryId"], message: "This category is already on the page" });
      seen.add(c.categoryId);
    });
  });
export type SectionCardsInput = z.infer<typeof sectionCardsInput>;

/** Remove one landing card (the Remove button saves at once). */
export const removeSectionCardInput = z.object({ section: z.enum(SECTIONS), categoryId: id });
export type RemoveSectionCardInput = z.infer<typeof removeSectionCardInput>;

/** All categories in display order (sort_order = position). */
export const categoryOrderInput = z.object({ ids: z.array(id).min(1).max(500) });
export type CategoryOrderInput = z.infer<typeof categoryOrderInput>;

/** Delete a category (sysadmin). moveTo is required when it still has products. */
export const deleteCategoryInput = z.object({
  moveTo: id.nullish().transform((v) => v ?? null),
  confirmName: z.string().trim().min(1).max(60),
});
export type DeleteCategoryInput = z.infer<typeof deleteCategoryInput>;
