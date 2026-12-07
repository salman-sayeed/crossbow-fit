import { z } from "zod";
import { CURRENCIES } from "../constants.ts";
import { normalizeBdPhone } from "../utils/phone.ts";
import { plainText, richTextHtml } from "../utils/richText.ts";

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

/** An image key: the file name the store serves under /images/ (R2 later). */
export const imageKey = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/, "Letters, numbers, dots, dashes and slashes only");

/** Where a banner links to: a path on our site ("/men/all") or a full https:// link. */
export const siteLink = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((v) => /^\/(?![\/\\])\S*$/.test(v) || /^https:\/\/[^\s/]+\.\S*$/.test(v), "Use a path like /men/all or a full https:// link");

/** ISO timestamp (admin pages convert their local date-time to UTC), or empty = none. Stored as ISO or null. */
export const optionalDate = z
  .union([z.iso.datetime({ offset: true }), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? new Date(v).toISOString() : null));

/**
 * Rich text (HTML from the admin editor). Sanitized here on every save
 * (allowlist in utils/richText.ts; plain text becomes paragraphs). The limit
 * counts the visible characters, not the tags.
 */
export const richText = (maxChars: number) =>
  z
    .string()
    .max(maxChars * 10 + 2_000, "Too long")
    .transform(richTextHtml)
    .refine((v) => plainText(v).length <= maxChars, `Up to ${maxChars.toLocaleString("en-US")} characters`);
