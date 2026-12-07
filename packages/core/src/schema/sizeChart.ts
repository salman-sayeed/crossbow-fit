import { z } from "zod";
import { richText } from "./common.ts";

const cell = z.string().trim().max(30);

/** Structured size table, e.g. columns ["Size", "Chest", "Length"], rows [["M", "40", "28"], ...]. */
export const sizeChartRows = z
  .object({
    columns: z.array(cell.min(1)).min(1).max(8),
    rows: z.array(z.array(cell)).min(1).max(20),
  })
  .superRefine((t, ctx) => {
    t.rows.forEach((r, i) => {
      if (r.length !== t.columns.length) {
        ctx.addIssue({ code: "custom", path: ["rows", i], message: `Each row needs ${t.columns.length} cells` });
      }
    });
  });
export type SizeChartRows = z.infer<typeof sizeChartRows>;

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const sizeChartInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    imageKey: optional(300), // R2 key (R2 comes later)
    note: richText(500).nullish().transform((v) => v || null),
    rows: sizeChartRows.nullish().transform((v) => v ?? null),
  })
  .refine((c) => c.imageKey || c.note || c.rows, { message: "Add a table, an image or a note", path: ["rows"] });
export type SizeChartInput = z.infer<typeof sizeChartInput>;

/** Attach one chart to many products at once; chartId null detaches. */
export const attachSizeChartInput = z.object({
  chartId: z.number().int().positive().nullable(),
  productIds: z.array(z.number().int().positive()).min(1).max(200),
});
export type AttachSizeChartInput = z.infer<typeof attachSizeChartInput>;
