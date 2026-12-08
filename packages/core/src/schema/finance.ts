import { z } from "zod";
import { EXPENSE_CATEGORIES } from "../constants.ts";
import { amount } from "./common.ts";

/** Order page (finance.view): courier fees as the courier charged them. null = not known. */
export const orderFeesInput = z.object({
  courierFee: amount.max(100_000).nullable(),
  codFee: amount.max(100_000).nullable(),
});
export type OrderFeesInput = z.infer<typeof orderFeesInput>;

const ymd = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "Date: YYYY-MM-DD").refine((d) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; // 2026-02-30 is not a day
}, "Not a real date");

export const expenseInput = z.object({
  date: ymd,
  category: z.enum(EXPENSE_CATEGORIES),
  amount: amount.min(1),
  note: z.string().trim().max(300).default(""),
});
export type ExpenseInput = z.infer<typeof expenseInput>;

/** /expenses?month=2026-12&category=ads. A bad month falls back to undefined (= this month). */
export const expenseQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().catch(undefined),
  category: z.enum(EXPENSE_CATEGORIES).optional().catch(undefined),
});
export type ExpenseQuery = z.infer<typeof expenseQuery>;
