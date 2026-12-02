import { z } from "zod";
import { DEFAULT_CURRENCY } from "../constants.ts";
import { amount, bdPhone, currency } from "./common.ts";

const optionalPhone = z.union([z.literal(""), bdPhone]).default("");
const optionalUrl = z.union([z.literal(""), z.url().max(300)]).default("");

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
  announcement: z.string().trim().max(300).default(""),
  contact: z
    .object({
      phone: optionalPhone,
      whatsapp: optionalPhone,
      email: z.union([z.literal(""), z.email().max(120)]).default(""),
      facebook: optionalUrl,
      instagram: optionalUrl,
    })
    .default({ phone: "", whatsapp: "", email: "", facebook: "", instagram: "" }),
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
