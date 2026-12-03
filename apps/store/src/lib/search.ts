import { env } from "cloudflare:workers";
import { z } from "zod";
import { type SearchResult, searchActiveProducts } from "@crossbow/core/db/store";
import { clientIp, underLimit } from "./http.ts";

export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_RESULTS = 8;

const queryInput = z.string().trim().min(SEARCH_MIN_CHARS).max(80);

export type SearchOutcome =
  | { ok: true; query: string; results: SearchResult[] }
  | { ok: false; error: "too_short" | "rate_limited" };

/** Shared by GET /api/search and the /search page. Same rate limit for both. */
export async function runSearch(request: Request, raw: string | null, limit = SEARCH_MAX_RESULTS): Promise<SearchOutcome> {
  const parsed = queryInput.safeParse(raw ?? "");
  if (!parsed.success) return { ok: false, error: "too_short" };
  if (!(await underLimit(env.SEARCH_LIMITER, `search:${clientIp(request)}`))) return { ok: false, error: "rate_limited" };
  return { ok: true, query: parsed.data, results: await searchActiveProducts(env.DB, parsed.data, limit) };
}
