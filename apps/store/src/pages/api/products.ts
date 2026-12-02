import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { AUDIENCES } from "@crossbow/core/constants";
import { listActiveProducts } from "@crossbow/core/db/store";
import { error, fieldErrors, json } from "../../lib/http.ts";

const query = z.object({
  audience: z.enum(AUDIENCES).optional(),
  category: z.string().trim().toLowerCase().max(80).regex(/^[a-z0-9-]+$/).optional(),
  featured: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  limit: z.coerce.number().int().min(1).max(60).default(24),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

/** GET /api/products?audience=men&category=accessories&featured=true&limit=24&offset=0 */
export const GET: APIRoute = async ({ url }) => {
  const parsed = query.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return error(400, "invalid_query", "Invalid filters", { fields: fieldErrors(parsed.error) });
  const { audience, category, featured, limit, offset } = parsed.data;
  const products = await listActiveProducts(env.DB, { audience, categorySlug: category, featured, limit, offset });
  return json({ ok: true, products }, 200, { "cache-control": "public, max-age=60" });
};
