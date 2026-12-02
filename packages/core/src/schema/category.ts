import { z } from "zod";
import { id, slug } from "./common.ts";

export const categoryInput = z.object({
  id: id.optional(), // present = update
  name: z.string().trim().min(1).max(60),
  slug,
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  active: z.boolean().default(true),
});
export type CategoryInput = z.infer<typeof categoryInput>;
