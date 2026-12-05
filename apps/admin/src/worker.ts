// Admin Worker entry: Astro handles every request (fetch); we add the cron jobs (scheduled).
// wrangler.jsonc "main" points here.

import handler from "@astrojs/cloudflare/entrypoints/server";
import { runPendingPhoneChecks, syncCourierOrders } from "@crossbow/core/couriers";
import { cleanupExpired } from "@crossbow/core/db/admin";
import { courierContext } from "./lib/couriers.ts";

const logged = (job: string, p: Promise<object>) =>
  p.then(
    (result) => console.log(JSON.stringify({ job, ...result })),
    (err) => {
      console.error(`${job} failed`, err);
      throw err; // shows as a failed cron run in the Cloudflare dashboard
    },
  );

export default {
  fetch: handler.fetch,

  async scheduled(controller, env, ctx) {
    // "0 21 * * *" = every day 21:00 UTC = 03:00 Dhaka.
    if (controller.cron === "0 21 * * *") ctx.waitUntil(logged("cleanup", cleanupExpired(env.DB, new Date(controller.scheduledTime))));
    // "*/5 * * * *": phone check for new (placed) orders. Courier errors never throw here.
    if (controller.cron === "*/5 * * * *") {
      ctx.waitUntil(logged("phone-check", runPendingPhoneChecks(env.DB, courierContext(env))));
      // Every 30 min: poll shipped courier bookings with no webhook news for 6 h (fallback when webhooks are lost).
      if (new Date(controller.scheduledTime).getUTCMinutes() % 30 === 0) ctx.waitUntil(logged("courier-sync", syncCourierOrders(env.DB, courierContext(env))));
    }
  },
} satisfies ExportedHandler<Env>;
