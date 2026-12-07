import { z } from "zod";
import {
  DEFAULT_CURRENCY,
  DELIVERY_ZONES,
  HERO_INTERVAL,
  HOME_SECTION_IDS,
  HOME_SECTION_ITEMS,
  type HomeSectionId,
  type PaymentMethod,
} from "../constants.ts";
import { amount, bdPhone, currency, imageKey, optionalDate, siteLink } from "./common.ts";

const optionalPhone = z.union([z.literal(""), bdPhone]).default("");
const optionalUrl = z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(300)]).default("");
/** A phone number for display: digits, spaces, +, -, brackets. Any country. */
const displayPhone = z
  .string()
  .trim()
  .max(30)
  .regex(/^(\+?[0-9][0-9 ()-]{5,28})?$/, "Enter a phone number")
  .default("");

/** Default zones: every zone must be in settings.deliveryZones exactly once. */
export const DEFAULT_DELIVERY_ZONES = [
  { id: "inside_dhaka", label: "Inside Dhaka city", charge: 70 },
  { id: "dhaka_suburb", label: "Dhaka sub-area (Savar, Keraniganj, Gazipur, Narayanganj…)", charge: 100 },
  { id: "outside_dhaka", label: "Outside Dhaka", charge: 130 },
] as const;

const deliveryZones = z
  .array(
    z.object({
      id: z.enum(DELIVERY_ZONES),
      label: z.string().trim().min(1).max(80),
      charge: amount,
    }),
  )
  .refine((zones) => DELIVERY_ZONES.every((id) => zones.filter((z) => z.id === id).length === 1), {
    message: `List each delivery zone once: ${DELIVERY_ZONES.join(", ")}`,
  });

const DEFAULT_HOME_SECTIONS = HOME_SECTION_IDS.map((id) => ({ id, visible: true }));

/** Every home section once, in the saved order. Unknown ids are dropped, missing ones (a new section) added at the end, shown. */
const homeSectionList = z.array(z.object({ id: z.string(), visible: z.boolean() })).max(20).transform((list) => {
  const known = new Set<string>(HOME_SECTION_IDS);
  const out: { id: HomeSectionId; visible: boolean }[] = [];
  for (const s of list) if (known.has(s.id) && !out.some((o) => o.id === s.id)) out.push({ id: s.id as HomeSectionId, visible: s.visible });
  for (const id of HOME_SECTION_IDS) if (!out.some((o) => o.id === id)) out.push({ id, visible: true });
  return out;
});

const productSectionDefault = (title: string, subtitle: string) => ({ title, subtitle, maxItems: HOME_SECTION_ITEMS.default });
const productSection = (title: string, subtitle: string) =>
  z
    .object({
      title: z.string().trim().min(1).max(60).default(title),
      subtitle: z.string().trim().max(120).default(subtitle),
      maxItems: z.number().int().min(HOME_SECTION_ITEMS.min).max(HOME_SECTION_ITEMS.max).default(HOME_SECTION_ITEMS.default),
    })
    .default(productSectionDefault(title, subtitle));

const DEFAULT_FEATURED_DROP = {
  desktopImageKey: "",
  mobileImageKey: "",
  eyebrow: "",
  title: "",
  subtitle: "",
  buttonText: "Shop now",
  link: "",
  startsAt: null,
  endsAt: null,
  textColor: "light" as const,
  textPosition: "left" as const,
};

/** The single settings document. */
export const settingsSchema = z.object({
  currency: currency.default(DEFAULT_CURRENCY),
  /** Delivery charge per zone. The server picks the zone from the district. */
  deliveryZones: deliveryZones.default(DEFAULT_DELIVERY_ZONES.map((z) => ({ ...z }))),
  /** Our numbers customers send bKash/Nagad money to. Empty = method not offered. */
  paymentNumbers: z
    .object({
      bkash: optionalPhone,
      nagad: optionalPhone,
    })
    .default({ bkash: "", nagad: "" }),
  storeOpen: z.boolean().default(false),
  /** Announcement bar messages. Empty = no bar. */
  announcements: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
  contact: z
    .object({
      /** Shown as written, e.g. "+880 1895 681526". Links strip the spaces. */
      phone: displayPhone,
      whatsapp: displayPhone,
      email: z.union([z.literal(""), z.email().max(120)]).default(""),
      address: z.string().trim().max(200).default(""),
      mapUrl: optionalUrl,
      messenger: optionalUrl,
    })
    .default({ phone: "", whatsapp: "", email: "", address: "", mapUrl: "", messenger: "" }),
  socials: z
    .object({
      facebook: optionalUrl,
      instagram: optionalUrl,
      tiktok: optionalUrl,
    })
    .default({ facebook: "", instagram: "", tiktok: "" }),
  /** Which payment badges the footer shows ("We accept"). Checkout uses paymentNumbers. */
  paymentMethods: z
    .object({
      cod: z.boolean().default(true),
      bkash: z.boolean().default(false),
      nagad: z.boolean().default(false),
      bank: z.boolean().default(false),
      card: z.boolean().default(false),
    })
    .default({ cod: true, bkash: false, nagad: false, bank: false, card: false }),
  /** Product page trust row and "Delivery & returns". */
  deliveryNote: z
    .string()
    .trim()
    .max(300)
    .default("Usually delivered in 1–2 days inside Dhaka and 3–5 days outside Dhaka."),
  /** Home page hero: seconds between slides. */
  heroInterval: z.number().int().min(HERO_INTERVAL.min).max(HERO_INTERVAL.max).default(HERO_INTERVAL.default),
  /** Home page hero: the image beside the carousel (desktop only). Empty imageKey = none. */
  heroSide: z
    .object({
      imageKey: z.union([z.literal(""), imageKey]).default(""),
      link: z.union([z.literal(""), siteLink]).default(""),
      alt: z.string().trim().max(200).default(""),
    })
    .superRefine((v, ctx) => {
      if (!v.imageKey) return;
      if (!v.link) ctx.addIssue({ code: "custom", path: ["link"], message: "Add a link for the side image" });
      if (!v.alt) ctx.addIssue({ code: "custom", path: ["alt"], message: "Describe the side image" });
    })
    .default({ imageKey: "", link: "", alt: "" }),
  /** Home page: section order, show/hide, and "don't repeat products across sections". */
  homeLayout: z
    .object({
      avoidRepeats: z.boolean().default(true),
      sections: homeSectionList.default(DEFAULT_HOME_SECTIONS),
    })
    .default({ avoidRepeats: true, sections: DEFAULT_HOME_SECTIONS }),
  /** Home page product sections: heading, subtitle, how many products. */
  homeProducts: z
    .object({
      newArrivals: productSection("New arrivals", "Fresh from the latest drop."),
      bestSelling: productSection("Best selling", "What everyone's wearing right now."),
      onSale: productSection("On sale", "Good pieces, better prices."),
    })
    .default({
      newArrivals: productSectionDefault("New arrivals", "Fresh from the latest drop."),
      bestSelling: productSectionDefault("Best selling", "What everyone's wearing right now."),
      onSale: productSectionDefault("On sale", "Good pieces, better prices."),
    }),
  /** Home page "featured drop" banner. Hidden without a desktop image or outside its dates. */
  featuredDrop: z
    .object({
      desktopImageKey: z.union([z.literal(""), imageKey]).default(""),
      /** Empty = phones use the desktop image. */
      mobileImageKey: z.union([z.literal(""), imageKey]).default(""),
      eyebrow: z.string().trim().max(40).default(""),
      title: z.string().trim().max(80).default(""),
      subtitle: z.string().trim().max(160).default(""),
      buttonText: z.string().trim().max(30).default("Shop now"),
      link: z.union([z.literal(""), siteLink]).default(""),
      startsAt: optionalDate,
      endsAt: optionalDate,
      textColor: z.enum(["light", "dark"]).default("light"),
      textPosition: z.enum(["left", "center"]).default("left"),
    })
    .superRefine((v, ctx) => {
      if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "The end must be after the start" });
      if (!v.desktopImageKey) return;
      if (!v.link) ctx.addIssue({ code: "custom", path: ["link"], message: "Add a link for the banner" });
      if (!v.title) ctx.addIssue({ code: "custom", path: ["title"], message: "Add a title for the banner" });
    })
    .default(DEFAULT_FEATURED_DROP),
  /** Home page dark brand band ("Our story" → /about). */
  brandStory: z
    .object({
      title: z.string().trim().min(1).max(100).default("Made for the street. Sharp enough for the room."),
      line: z.string().trim().max(200).default("Old-school style for a new generation, made in Bangladesh."),
      buttonText: z.string().trim().min(1).max(30).default("Our story"),
    })
    .default({
      title: "Made for the street. Sharp enough for the room.",
      line: "Old-school style for a new generation, made in Bangladesh.",
      buttonText: "Our story",
    }),
});
export type Settings = z.infer<typeof settingsSchema>;

/** Any subset of the fields, nested objects included (arrays are replaced whole). */
export type SettingsPatch = DeepPartial<Settings>;
type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends readonly unknown[] ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K];
};

/**
 * A patch schema: every field optional and WITHOUT its default, nested objects too.
 * Zod 4 fills `.default()` values even inside `.partial()`, so a plain partial
 * turned `{ heroInterval: 7 }` into one that also reset heroSide (the side image)
 * and the home sections. A field left out must stay left out: `updateSettings` then
 * keeps the saved value and validates the merged document with the full schema.
 */
function patchOf(field: z.ZodType): z.ZodType {
  const inner = field instanceof z.ZodDefault ? (field.unwrap() as z.ZodType) : field;
  if (!(inner instanceof z.ZodObject)) return inner;
  return z.object(Object.fromEntries(Object.entries(inner.shape).map(([k, f]) => [k, patchOf(f as z.ZodType).optional()])));
}

/** Admin edit: any subset of fields. */
export const settingsPatch = patchOf(settingsSchema) as z.ZodType<SettingsPatch>;

/** Admin → Homepage page: the home page settings it edits, any of them (each tab saves its own). */
const HOMEPAGE_FIELDS = { heroInterval: true, heroSide: true, homeLayout: true, homeProducts: true, featuredDrop: true, brandStory: true } as const;
export type HeroSettingsInput = Pick<SettingsPatch, keyof typeof HOMEPAGE_FIELDS>;
export const heroSettingsInput = (patchOf(settingsSchema.pick(HOMEPAGE_FIELDS)) as z.ZodType<HeroSettingsInput>).refine((v) => Object.keys(v).length > 0, "Nothing to save");

/**
 * Admin → Settings page tabs: which fields each saves, and who may save it.
 * Delivery and Payments are sysadmin only (settings.delivery / settings.payments).
 */
export const SETTINGS_TABS = {
  general: { label: "General", permission: "settings.edit", input: settingsSchema.pick({ storeOpen: true, announcements: true }).required() },
  contact: { label: "Contact & social", permission: "settings.edit", input: settingsSchema.pick({ contact: true, socials: true }).required() },
  delivery: { label: "Delivery", permission: "settings.delivery", input: settingsSchema.pick({ deliveryZones: true, deliveryNote: true }).required() },
  payments: { label: "Payments", permission: "settings.payments", input: settingsSchema.pick({ paymentNumbers: true, paymentMethods: true }).required() },
} as const;
export type SettingsTab = keyof typeof SETTINGS_TABS;
export const SETTINGS_TAB_IDS = Object.keys(SETTINGS_TABS) as SettingsTab[];

/**
 * Used when no settings row exists yet. The store stays closed until an
 * admin saves real settings.
 */
export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({ storeOpen: false });

/**
 * Payment methods checkout offers: switched on in paymentMethods, and for
 * bKash/Nagad only when we have a number to receive money on.
 */
export function checkoutPaymentMethods(s: Pick<Settings, "paymentMethods" | "paymentNumbers">): PaymentMethod[] {
  const out: PaymentMethod[] = [];
  if (s.paymentMethods.cod) out.push("cod");
  if (s.paymentMethods.bkash && s.paymentNumbers.bkash) out.push("bkash");
  if (s.paymentMethods.nagad && s.paymentNumbers.nagad) out.push("nagad");
  return out;
}
