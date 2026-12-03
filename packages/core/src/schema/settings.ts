import { z } from "zod";
import { DEFAULT_CURRENCY } from "../constants.ts";
import { amount, bdPhone, currency } from "./common.ts";

const optionalPhone = z.union([z.literal(""), bdPhone]).default("");
const optionalUrl = z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(300)]).default("");
/** A phone number for display: digits, spaces, +, -, brackets. Any country. */
const displayPhone = z
  .string()
  .trim()
  .max(30)
  .regex(/^(\+?[0-9][0-9 ()-]{5,28})?$/, "Enter a phone number")
  .default("");

/** The single settings document. */
export const settingsSchema = z.object({
  currency: currency.default(DEFAULT_CURRENCY),
  deliveryCharge: z.object({
    insideDhaka: amount,
    outsideDhaka: amount,
  }),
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
  blockedPhones: z.array(bdPhone).max(5_000).default([]),
});
export type Settings = z.infer<typeof settingsSchema>;

/** Admin edit: any subset of top-level fields. */
export const settingsPatch = settingsSchema.partial();
export type SettingsPatch = z.infer<typeof settingsPatch>;

/**
 * Used when no settings row exists yet. The store stays closed until an
 * admin saves real settings.
 */
export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({
  deliveryCharge: { insideDhaka: 0, outsideDhaka: 0 },
  storeOpen: false,
});
