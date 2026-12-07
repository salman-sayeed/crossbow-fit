import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { getSizeChart } from "@crossbow/core/db/store";
import { richTextHtml } from "@crossbow/core/utils/richText";
import { productImageUrl } from "../../../lib/images.ts";
import { error, json } from "../../../lib/http.ts";

const id = z.coerce.number().int().positive().max(1_000_000_000);

/**
 * GET /api/size-charts/12 → { ok, chart: { id, name, image, note, rows } }
 * note = sanitized rich text HTML (or null).
 * Public and rarely changed, so browsers and Cloudflare may cache it for 5 minutes.
 */
export const GET: APIRoute = async ({ params }) => {
  const parsed = id.safeParse(params.id);
  if (!parsed.success) return error(404, "not_found", "Size chart not found");
  const chart = await getSizeChart(env.DB, parsed.data);
  if (!chart) return error(404, "not_found", "Size chart not found");
  const { imageKey, note, ...rest } = chart;
  return json(
    { ok: true, chart: { ...rest, note: richTextHtml(note) || null, image: imageKey ? productImageUrl(imageKey) : null } },
    200,
    { "cache-control": "public, max-age=300" },
  );
};
