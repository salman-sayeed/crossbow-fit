import { z } from "zod";
import { SECTIONS, SECTION_ALL_SLUG } from "../constants.ts";
import {
  COLLECTION_SORT_MODES,
  MAX_COLLECTION_PRODUCTS,
  NAV_HIGHLIGHTS,
  NAV_LABEL_MAX,
  NAV_LINK_TYPES,
  NAV_PAGE_KEYS,
  isCustomNavUrl,
} from "../navigation.ts";
import { id, imageKey, optionalDate, richText, slug } from "./common.ts";

const endsAfterStart = (v: { startsAt: string | null; endsAt: string | null }) => !v.startsAt || !v.endsAt || v.endsAt > v.startsAt;
const optionalKey = z.union([imageKey, z.literal(""), z.null()]).transform((v) => v || null);

/** Collection create / update (Basics + Products source + Cover). Manual product lists are saved separately. */
export const collectionInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    slug: slug.refine((s) => s !== SECTION_ALL_SLUG, `"${SECTION_ALL_SLUG}" is reserved`),
    description: richText(1_000).default(""),
    active: z.boolean().default(true),
    startsAt: optionalDate,
    endsAt: optionalDate,
    source: z.enum(["manual", "filter"]),
    filterSection: z.enum(SECTIONS).nullable().default(null),
    filterCategoryId: id.nullable().default(null),
    sortMode: z.enum(COLLECTION_SORT_MODES).default("manual"),
    coverDesktopKey: optionalKey.default(null),
    coverMobileKey: optionalKey.default(null),
  })
  .refine(endsAfterStart, { path: ["endsAt"], message: "The end must be after the start" })
  .refine((v) => v.source === "manual" || v.filterSection || v.filterCategoryId, {
    path: ["filterSection"],
    message: "Pick a section or a category",
  })
  // Filters only apply to filter collections; manual ones keep their own order mode.
  .transform((v) => (v.source === "manual" ? { ...v, filterSection: null, filterCategoryId: null } : { ...v, sortMode: v.sortMode === "manual" ? ("newest" as const) : v.sortMode }));
export type CollectionInput = z.infer<typeof collectionInput>;

/** The whole manual product list in order (saving replaces it). */
export const collectionProductsInput = z.object({
  productIds: z
    .array(id)
    .max(MAX_COLLECTION_PRODUCTS, `At most ${MAX_COLLECTION_PRODUCTS} products`)
    .refine((ids) => new Set(ids).size === ids.length, "Each product once"),
});
export type CollectionProductsInput = z.infer<typeof collectionProductsInput>;

/** Filter preview count (GET query). */
export const collectionFilterQuery = z.object({
  section: z.enum(SECTIONS).optional().catch(undefined),
  categoryId: z.coerce.number().int().positive().optional().catch(undefined),
});

/** A menu item (create / update). The target depends on the link type. */
export const navItemInput = z
  .object({
    label: z.string().trim().min(1, "Add a label").max(NAV_LABEL_MAX, `Up to ${NAV_LABEL_MAX} characters`),
    linkType: z.enum(NAV_LINK_TYPES),
    target: z.string().trim().min(1, "Pick where it goes").max(300),
    highlight: z.enum(NAV_HIGHLIGHTS).default("none"),
    showDesktop: z.boolean().default(true),
    showMobile: z.boolean().default(true),
    startsAt: optionalDate,
    endsAt: optionalDate,
    visible: z.boolean().default(true),
  })
  .refine(endsAfterStart, { path: ["endsAt"], message: "The end must be after the start" })
  .refine((v) => v.showDesktop || v.showMobile, { path: ["showDesktop"], message: "Show it on desktop, mobile or both" })
  .superRefine((v, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: "custom", path: ["target"], message });
    if (v.linkType === "section" && !(SECTIONS as readonly string[]).includes(v.target)) bad("Pick a section");
    if ((v.linkType === "category" || v.linkType === "collection") && !/^[1-9]\d{0,9}$/.test(v.target)) bad(`Pick a ${v.linkType}`);
    if (v.linkType === "page" && !(NAV_PAGE_KEYS as string[]).includes(v.target)) bad("Pick a page");
    if (v.linkType === "custom" && !isCustomNavUrl(v.target)) bad("Use a path starting with / or a full https:// link");
  });
export type NavItemInput = z.infer<typeof navItemInput>;

export const navOrderInput = z.object({
  ids: z
    .array(id)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, "Each item once"),
});

export const navVisibleInput = z.object({ visible: z.boolean() });
