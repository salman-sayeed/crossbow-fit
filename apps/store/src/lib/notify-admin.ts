// Tell the admin Worker about a new order / cancel request / message, so it can send push notifications.
// Service binding RPC (ADMIN_NOTIFY → crossbow-fit-admin, entrypoint Notifier): no public endpoint, no secrets here.
// Runs after the response (waitUntil) with a timeout; a failure is logged and never affects the customer.
import { env, waitUntil } from "cloudflare:workers";
import type { StoreNotifyEvent } from "@crossbow/core/notifications";

type Notifier = { storeEvent(e: StoreNotifyEvent): Promise<void> };

export function notifyAdmin(e: StoreNotifyEvent): void {
  const binding = (env as unknown as { ADMIN_NOTIFY?: Notifier }).ADMIN_NOTIFY;
  if (!binding) return;
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 10_000));
  try {
    waitUntil(Promise.race([binding.storeEvent(e), timeout]).catch((err) => console.warn("admin notify failed", e.kind, String(err))));
  } catch (err) {
    console.warn("admin notify failed", e.kind, String(err));
  }
}
