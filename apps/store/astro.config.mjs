// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, readFileSync, readdirSync } from "node:fs";

/** The store must never import admin-only db functions (see CLAUDE.md). Fails dev and build. */
const blockAdminDb = {
  name: "crossbow:block-admin-db",
  enforce: /** @type {const} */ ("pre"),
  /** @param {string} id @param {string | undefined} importer */
  resolveId(id, importer) {
    if (id === "@crossbow/core/db/admin" || id === "@crossbow/core/couriers" || id === "@crossbow/core/push" || /packages\/core\/src\/(db\/admin(\.ts)?|couriers\/|push\/)/.test(id)) {
      throw new Error(`apps/store must not import admin db, courier or push code ("${id}" from ${importer})`);
    }
    return null;
  },
};

/**
 * Payment logo files in public/payments/ (footer "We accept"), read at build
 * time with their aspect ratio so the <img> gets width/height (no layout shift).
 * @param {string} file
 */
function logoSize(file) {
  const buf = readFileSync(new URL(file, paymentsDir));
  if (file.endsWith(".png")) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  const svg = buf.toString("utf8");
  const vb = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(svg);
  if (vb) return { w: Number(vb[1]), h: Number(vb[2]) };
  const w = /\swidth="([\d.]+)/.exec(svg), h = /\sheight="([\d.]+)/.exec(svg);
  return w && h ? { w: Number(w[1]), h: Number(h[1]) } : { w: 1, h: 1 };
}
const paymentsDir = new URL("./public/payments/", import.meta.url);
const paymentLogos = Object.fromEntries(
  (existsSync(paymentsDir) ? readdirSync(paymentsDir) : [])
    .filter((f) => /\.(svg|png)$/.test(f))
    .map((f) => [f, logoSize(f)]),
);

export default defineConfig({
  // Canonical, Open Graph, JSON-LD and sitemap URLs use this, whatever host served the request.
  site: "https://crossbowfit.studio",
  // Old policy pages, merged into /policies. 301 so old links and search results keep working.
  redirects: {
    "/shipping-delivery": { status: 301, destination: "/policies#shipping" },
    "/returns-exchange": { status: 301, destination: "/policies#returns" },
    "/terms": { status: 301, destination: "/policies#terms" },
  },
  output: "server",
  // Admin sessions live in our own D1 table (see CLAUDE.md), not Astro/KV sessions.
  session: false,
  // No UI framework: store scripts are vanilla (CLAUDE.md).
  adapter: cloudflare({
    // We don't use Astro's image service (R2 comes later), so no IMAGES binding.
    imageService: "passthrough",
    // Both apps keep local D1 data in one place (repo root), so in local dev
    // the store and admin see the same database, like in production.
    persistState: { path: "../../.wrangler/state" },
  }),
  vite: {
    plugins: [blockAdminDb, tailwindcss()],
    define: { __PAYMENT_LOGOS__: JSON.stringify(paymentLogos) },
  },
});
