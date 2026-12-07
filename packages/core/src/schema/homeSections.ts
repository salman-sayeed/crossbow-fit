import { z } from "zod";
import { SECTIONS } from "../constants.ts";
import { HOME_PRODUCT_SORTS, HOME_ROWS } from "../homeSections.ts";
import { NAV_LINK_TYPES, NAV_PAGE_KEYS, isCustomNavUrl } from "../navigation.ts";
import { id, imageKey, optionalDate } from "./common.ts";

/** Where a banner or band links to: the same picker as the header menu (section / category / collection / page / custom). */
export const homeLink = z
  .object({ type: z.enum(NAV_LINK_TYPES), target: z.string().trim().min(1, "Pick where it goes").max(300) })
  .superRefine((v, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: "custom", path: ["target"], message });
    if (v.type === "section" && !(SECTIONS as readonly string[]).includes(v.target)) bad("Pick a section");
    if ((v.type === "category" || v.type === "collection") && !/^[1-9]\d{0,9}$/.test(v.target)) bad(`Pick a ${v.type}`);
    if (v.type === "page" && !(NAV_PAGE_KEYS as string[]).includes(v.target)) bad("Pick a page");
    if (v.type === "custom" && !isCustomNavUrl(v.target)) bad("Use a path starting with / or a full https:// link");
  });
export type HomeLink = z.infer<typeof homeLink>;

const rows = {
  desktopRows: z.number().int().min(HOME_ROWS.desktop.min).max(HOME_ROWS.desktop.max).default(HOME_ROWS.desktop.default),
  phoneRows: z.number().int().min(HOME_ROWS.phone.min).max(HOME_ROWS.phone.max).default(HOME_ROWS.phone.default),
  viewAll: z.boolean().default(true),
};
const text = (max: number) => z.string().trim().max(max).default("");
const optionalImage = z.union([imageKey, z.literal("")]).default("");
const requiredImage = (message: string) => z.string({ error: message }).trim().min(1, message).pipe(imageKey);

/** config per type. Unknown keys are dropped. */
export const HOME_SECTION_CONFIG = {
  hero: z.object({}),
  category_row: z.object({ carousel: z.boolean().default(true) }),
  new_arrivals: z.object(rows),
  best_selling: z.object(rows),
  product_section: z
    .object({
      source: z.enum(["collection", "filter", "on_sale"]),
      collectionId: id.nullable().default(null),
      filterSection: z.enum(SECTIONS).nullable().default(null),
      filterCategoryId: id.nullable().default(null),
      sort: z.enum(HOME_PRODUCT_SORTS).default("newest"),
      ...rows,
    })
    .superRefine((v, ctx) => {
      if (v.source === "collection" && !v.collectionId) ctx.addIssue({ code: "custom", path: ["collectionId"], message: "Pick a collection" });
      if (v.source === "filter" && !v.filterSection && !v.filterCategoryId)
        ctx.addIssue({ code: "custom", path: ["filterSection"], message: "Pick a section or a category" });
      if (v.sort === "featured" && v.source !== "collection") ctx.addIssue({ code: "custom", path: ["sort"], message: "Collection order needs a collection" });
      if (v.sort === "discount" && v.source !== "on_sale") ctx.addIssue({ code: "custom", path: ["sort"], message: "Biggest discount is for On sale" });
    })
    // Keep only what the source uses.
    .transform((v) => ({
      ...v,
      collectionId: v.source === "collection" ? v.collectionId : null,
      filterSection: v.source === "filter" ? v.filterSection : null,
      filterCategoryId: v.source === "filter" ? v.filterCategoryId : null,
    })),
  banner_full: z.object({
    desktopImageKey: requiredImage("Add a desktop image"),
    /** Empty = phones use the desktop image. */
    mobileImageKey: optionalImage,
    alt: text(200),
    eyebrow: text(40),
    line: text(160),
    buttonText: text(30),
    link: homeLink,
    textPosition: z.enum(["left", "center"]).default("left"),
    textColor: z.enum(["light", "dark"]).default("light"),
  }),
  banner_split: z.object({
    panels: z
      .array(
        z.object({
          desktopImageKey: requiredImage("Add a desktop image to both panels"),
          mobileImageKey: optionalImage,
          alt: text(200),
          eyebrow: text(40),
          title: z.string().trim().min(1, "Add a title").max(80),
          buttonText: text(30),
          link: homeLink,
        }),
      )
      .length(2, "Two panels"),
  }),
  text_band: z.object({
    line: text(200),
    buttonText: text(30),
    /** null = no button. */
    link: homeLink.nullable().default(null),
    tone: z.enum(["dark", "light"]).default("dark"),
  }),
} as const;

export type HomeSectionConfig = { [K in keyof typeof HOME_SECTION_CONFIG]: z.infer<(typeof HOME_SECTION_CONFIG)[K]> };

const base = {
  subtitle: z.string().trim().max(160).nullable().default(null).transform((v) => v || null),
  visible: z.boolean().default(true),
  startsAt: optionalDate,
  endsAt: optionalDate,
};
const optionalTitle = z.string().trim().max(80).nullable().default(null).transform((v) => v || null);
const requiredTitle = z.string().trim().min(1, "Add a title").max(80);

/** Create / update one section. The type never changes after create; built-ins are never created. */
export const homeSectionInput = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("hero"), title: optionalTitle, ...base, config: HOME_SECTION_CONFIG.hero.default({}) }),
    z.object({ type: z.literal("category_row"), title: requiredTitle, ...base, config: HOME_SECTION_CONFIG.category_row }),
    z.object({ type: z.literal("new_arrivals"), title: requiredTitle, ...base, config: HOME_SECTION_CONFIG.new_arrivals }),
    z.object({ type: z.literal("best_selling"), title: requiredTitle, ...base, config: HOME_SECTION_CONFIG.best_selling }),
    z.object({ type: z.literal("product_section"), title: requiredTitle, ...base, config: HOME_SECTION_CONFIG.product_section }),
    z.object({ type: z.literal("banner_full"), title: requiredTitle, ...base, config: HOME_SECTION_CONFIG.banner_full }),
    z.object({ type: z.literal("banner_split"), title: optionalTitle, ...base, config: HOME_SECTION_CONFIG.banner_split }),
    z.object({ type: z.literal("text_band"), title: requiredTitle, ...base, config: HOME_SECTION_CONFIG.text_band }),
  ])
  .refine((v) => !v.startsAt || !v.endsAt || v.endsAt > v.startsAt, { path: ["endsAt"], message: "The end must be after the start" });
export type HomeSectionInput = z.infer<typeof homeSectionInput>;

/** Every section id except the hero, in the new order (the hero stays first). */
export const homeSectionOrderInput = z.object({
  ids: z
    .array(id)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, "Each section once"),
});

export const homeSectionVisibleInput = z.object({ visible: z.boolean() });
