// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  site: "https://sysadmin.crossbowfit.studio",
  output: "server",
  // Admin sessions live in our own D1 table (see CLAUDE.md), not Astro/KV sessions.
  session: false,
  adapter: cloudflare({
    // We don't use Astro's image service (R2 comes later), so no IMAGES binding.
    imageService: "passthrough",
    // Both apps keep local D1 data in one place (repo root), so in local dev
    // the store and admin see the same database, like in production.
    persistState: { path: "../../.wrangler/state" },
  }),
  vite: {
    plugins: [tailwindcss()],
  },
});
