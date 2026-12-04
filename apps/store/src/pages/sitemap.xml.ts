import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { getSitemapEntries } from "@crossbow/core/db/store";

/** Indexable pages that don't come from the database. Cart, checkout, search, track are noindex. */
const STATIC_PATHS = ["/", "/shop", "/men", "/women", "/unisex", "/accessories", "/policies", "/privacy", "/about", "/contact", "/faq"];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** GET /sitemap.xml: static pages, /shop/<category>, /product/<slug>. Cached 1 h to spare D1 reads. */
export const GET: APIRoute = async ({ site, url }) => {
  const base = site ?? url;
  const { products, categories } = await getSitemapEntries(env.DB);
  const entry = (path: string, lastmod?: string) =>
    `<url><loc>${esc(new URL(path, base).href)}</loc>${lastmod ? `<lastmod>${esc(lastmod.slice(0, 10))}</lastmod>` : ""}</url>`;
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...STATIC_PATHS.map((p) => entry(p)),
    ...categories.map((c) => entry(`/shop/${c.slug}`, c.updatedAt)),
    ...products.map((p) => entry(`/product/${p.slug}`, p.updatedAt)),
    "</urlset>",
  ].join("\n");
  return new Response(body, {
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
};
