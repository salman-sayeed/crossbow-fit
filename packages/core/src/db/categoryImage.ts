// The one rule for which picture a category shows (home page row, landing
// page cards, admin previews): the first image key given, else the category's
// newest active product photo.
//   Home row:      home_image_key → first section card image → product photo
//   Landing card:  that card's image → the home row chain
// SQL pieces for the queries that feed it live here too.

import { SECTIONS } from "../constants.ts";
import { parseJson, placeholders } from "./client.ts";
import type { ProductImage } from "./products.ts";

/**
 * The first section card image of category `catExpr`, by section order
 * (men, women, unisex, accessories). Naming every section makes it 4 key
 * lookups on section_categories' primary key (section, category_id), not a scan.
 * Bind CARD_IMAGE_PARAMS where it appears.
 */
export const firstCardImageSql = (catExpr: string) =>
  `(SELECT sc.image_key FROM section_categories sc
      WHERE sc.section IN (${placeholders(SECTIONS.length)}) AND sc.category_id = ${catExpr} AND sc.image_key IS NOT NULL
      ORDER BY ${`CASE sc.section ${SECTIONS.map((s, i) => `WHEN '${s}' THEN ${i}`).join(" ")} END`}, sc.sort_order LIMIT 1)`;
export const CARD_IMAGE_PARAMS: readonly string[] = SECTIONS;

/**
 * @param keys image keys in priority order (null/empty = not set)
 * @param sampleImages the newest product's `images` JSON, the last fallback
 */
export function resolveCategoryImage(name: string, keys: (string | null | undefined)[], sampleImages: string | null): ProductImage | null {
  const key = keys.find((k) => k);
  if (key) return { key, alt: name };
  return parseJson<ProductImage[]>(sampleImages, [])[0] ?? null;
}
