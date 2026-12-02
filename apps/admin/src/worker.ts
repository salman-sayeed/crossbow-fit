// Admin Worker entry: Astro handles every request (fetch); we add the daily
// cleanup cron (scheduled). wrangler.jsonc "main" points here.

import handler from "@astrojs/cloudflare/entrypoints/server";
import { cleanupExpired } from "@crossbow/core/db/admin";

export default {
  fetch: handler.fetch,

  // Cron "0 21 * * *" = every day 21:00 UTC = 03:00 Dhaka.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      cleanupExpired(env.DB, new Date(controller.scheduledTime)).then(
        (result) => console.log(JSON.stringify({ job: "cleanup", ...result })),
        (err) => {
          console.error("cleanup failed", err);
          throw err; // shows as a failed cron run in the Cloudflare dashboard
        },
      ),
    );
  },
} satisfies ExportedHandler<Env>;
