// Push config from this Worker's secrets (VAPID_*), and a fire-and-forget helper for routes and crons.
import { env, waitUntil } from "cloudflare:workers";
import { type PushConfig, vapidKeysValid } from "@crossbow/core/push";

/** null = keys missing or malformed: nothing is sent and the Notifications page says so. */
export function pushConfig(e: Partial<Cloudflare.Env> = env): PushConfig | null {
  const keys = { publicKey: e.VAPID_PUBLIC_KEY?.trim() ?? "", privateKey: e.VAPID_PRIVATE_KEY?.trim() ?? "", subject: e.VAPID_SUBJECT?.trim() ?? "" };
  return vapidKeysValid(keys) ? { keys } : null;
}

/** Send in the background (after the response). Never blocks or fails the request. */
export function pushInBackground(job: (cfg: PushConfig) => Promise<unknown>): void {
  const cfg = pushConfig();
  if (!cfg) return;
  waitUntil(job(cfg).catch((err) => console.error("push job failed", err)));
}
