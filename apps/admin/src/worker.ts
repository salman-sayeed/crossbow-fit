// Admin Worker entry: Astro handles every request (fetch); we add the cron jobs (scheduled)
// and the Notifier entrypoint the store calls over a service binding (push notifications).
// wrangler.jsonc "main" points here.

import { WorkerEntrypoint } from "cloudflare:workers";
import handler from "@astrojs/cloudflare/entrypoints/server";
import { runPendingPhoneChecks, syncCourierOrders } from "@crossbow/core/couriers";
import { cleanupExpired } from "@crossbow/core/db/admin";
import { sendDailySummary, notifyStoreEvent } from "@crossbow/core/push";
import { storeNotifyEventInput } from "@crossbow/core/schema";
import { courierContext } from "./lib/couriers.ts";
import { pushConfig } from "./lib/push.ts";

const logged = (job: string, p: Promise<object>) =>
  p.then(
    (result) => console.log(JSON.stringify({ job, ...result })),
    (err) => {
      console.error(`${job} failed`, err);
      throw err; // shows as a failed cron run in the Cloudflare dashboard
    },
  );

/**
 * RPC for the store Worker only (service binding ADMIN_NOTIFY, entrypoint "Notifier").
 * Not reachable from the internet. Takes ids only and reads the rest from D1 itself.
 * Returns at once; the sending runs after (waitUntil), so the store never waits on push services.
 */
export class Notifier extends WorkerEntrypoint<Env> {
  async storeEvent(raw: unknown): Promise<void> {
    const parsed = storeNotifyEventInput.safeParse(raw);
    const cfg = pushConfig(this.env);
    if (!parsed.success || !cfg) return;
    this.ctx.waitUntil(notifyStoreEvent(this.env.DB, cfg, parsed.data));
  }
}

export default {
  fetch: handler.fetch,

  async scheduled(controller, env, ctx) {
    // "0 21 * * *" = every day 21:00 UTC = 03:00 Dhaka.
    if (controller.cron === "0 21 * * *") ctx.waitUntil(logged("cleanup", cleanupExpired(env.DB, new Date(controller.scheduledTime))));
    // "0 15 * * *" = 21:00 Dhaka: the daily summary push (only if VAPID keys are set).
    if (controller.cron === "0 15 * * *") {
      const cfg = pushConfig(env);
      if (cfg) ctx.waitUntil(sendDailySummary(env.DB, { ...cfg, now: () => new Date(controller.scheduledTime) }));
    }
    // "*/5 * * * *": phone check for new (placed) orders. Courier errors never throw here.
    if (controller.cron === "*/5 * * * *") {
      ctx.waitUntil(logged("phone-check", runPendingPhoneChecks(env.DB, courierContext(env))));
      // Every 30 min: poll shipped courier bookings with no webhook news for 6 h (fallback when webhooks are lost).
      if (new Date(controller.scheduledTime).getUTCMinutes() % 30 === 0) ctx.waitUntil(logged("courier-sync", syncCourierOrders(env.DB, courierContext(env))));
    }
  },
} satisfies ExportedHandler<Env>;
