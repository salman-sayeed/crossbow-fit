// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import preact from "@astrojs/preact";

/** The store must never import admin-only db functions (see CLAUDE.md). Fails dev and build. */
const blockAdminDb = {
  name: "crossbow:block-admin-db",
  enforce: /** @type {const} */ ("pre"),
  /** @param {string} id @param {string | undefined} importer */
  resolveId(id, importer) {
    if (id === "@crossbow/core/db/admin" || /packages\/core\/src\/db\/admin(\.ts)?$/.test(id)) {
      throw new Error(`apps/store must not import admin db functions ("${id}" from ${importer})`);
    }
    return null;
  },
};

export default defineConfig({
  output: "server",
  // Admin sessions live in our own D1 table (see CLAUDE.md), not Astro/KV sessions.
  session: false,
  // Preact only for small islands (cart, checkout form).
  integrations: [preact()],
  adapter: cloudflare({
    // We don't use Astro's image service (R2 comes later), so no IMAGES binding.
    imageService: "passthrough",
    // Both apps keep local D1 data in one place (repo root), so in local dev
    // the store and admin see the same database, like in production.
    persistState: { path: "../../.wrangler/state" },
  }),
  vite: {
    plugins: [blockAdminDb, tailwindcss()],
  },
});
