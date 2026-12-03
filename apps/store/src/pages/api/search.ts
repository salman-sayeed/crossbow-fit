import type { APIRoute } from "astro";
import { formatMoney } from "@crossbow/core/utils/money";
import { json, tooManyRequests } from "../../lib/http.ts";
import { productImageUrl } from "../../lib/images.ts";
import { runSearch } from "../../lib/search.ts";

/**
 * GET /api/search?q=tee → up to 8 active products whose name matches.
 * Shaped for the header search: prices come pre-formatted so the browser
 * script needs no money code.
 */
export const GET: APIRoute = async ({ request, url }) => {
  const outcome = await runSearch(request, url.searchParams.get("q"));
  if (!outcome.ok) {
    if (outcome.error === "rate_limited") return tooManyRequests();
    return json({ ok: true, results: [] });
  }
  const results = outcome.results.map((r) => ({
    url: `/product/${r.slug}`,
    name: r.name,
    price: formatMoney(r.price, r.currency),
    image: r.image ? productImageUrl(r.image.key, 96) : null,
  }));
  return json({ ok: true, results }, 200, { "cache-control": "public, max-age=60" });
};
