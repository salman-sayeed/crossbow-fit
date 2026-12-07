import { z } from "zod";
import { PUSH_TYPES, pushEndpointAllowed } from "../notifications.ts";

const b64u = (bytes: number) =>
  z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/, "Invalid key").refine((s) => Math.floor((s.replace(/=+$/, "").length * 3) / 4) === bytes, "Invalid key length");

/** POST /api/push/subscriptions: the browser's PushSubscription.toJSON() + a device name. */
export const pushSubscriptionInput = z.object({
  endpoint: z.string().max(1000).refine(pushEndpointAllowed, "Not a supported push service"),
  keys: z.object({ p256dh: b64u(65), auth: b64u(16) }),
  label: z.string().trim().max(60).nullish().transform((v) => v || null),
});

export const notificationPrefsInput = z.object(Object.fromEntries(PUSH_TYPES.map((t) => [t, z.boolean()])) as Record<(typeof PUSH_TYPES)[number], z.ZodBoolean>);

/** What the store sends over the service binding (checked again in the admin Worker). */
export const storeNotifyEventInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("order_placed"), orderNo: z.string().max(20) }),
  z.object({ kind: z.literal("cancel_requested"), orderNo: z.string().max(20) }),
  z.object({ kind: z.literal("contact_message"), id: z.number().int().positive() }),
]);
