import { z } from "zod";
import { CURRENCIES } from "../constants.ts";
import { normalizeBdPhone } from "../utils/phone.ts";

/** Whole taka, >= 0. */
export const amount = z.number().int().min(0).max(10_000_000);

export const currency = z.enum(CURRENCIES);

export const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes");

/** Accepts any common BD format, outputs "01XXXXXXXXX". */
export const bdPhone = z.string().transform((value, ctx) => {
  const phone = normalizeBdPhone(value);
  if (!phone) {
    ctx.addIssue({ code: "custom", message: "Enter a valid Bangladesh mobile number" });
    return z.NEVER;
  }
  return phone;
});

/** Trimmed text; empty string becomes undefined. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const id = z.number().int().positive();
