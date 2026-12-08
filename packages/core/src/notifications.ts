// Admin push notifications: the types, who may get them, and the events the store sends.
// Pure rules (no db, no crypto): safe for the store (event types), the admin page and core.
import { type Permission, type PermissionSubject, can } from "./permissions.ts";

export const PUSH_TYPES = ["order_new", "cancel_request", "payment_verify", "message_new", "courier_problem", "daily_summary"] as const;
export type PushType = (typeof PUSH_TYPES)[number];

/** Label, help and the permissions needed (all of them). Order details only go to people who can view orders. */
export const PUSH_TYPE_INFO: Record<PushType, { label: string; help: string; needs: Permission[] }> = {
  order_new: { label: "New order", help: "Order number, total, payment method and district.", needs: ["orders.view"] },
  cancel_request: { label: "Cancel request", help: "A customer asked to cancel on the tracking page.", needs: ["orders.view"] },
  payment_verify: { label: "Payment to verify", help: "A new bKash or Nagad order (sent instead of “New order”).", needs: ["orders.view", "payments.verify"] },
  message_new: { label: "New message", help: "Someone used the contact form.", needs: ["messages.view"] },
  courier_problem: { label: "Courier problem", help: "Booking failed, delivery failed or on hold, returned.", needs: ["orders.view"] },
  daily_summary: { label: "Daily summary", help: "Every evening at 9 pm: today's orders, what's waiting and low stock.", needs: ["orders.view"] },
};

export type NotificationPrefs = Record<PushType, boolean>;
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = Object.fromEntries(PUSH_TYPES.map((t) => [t, true])) as NotificationPrefs;

/** May this admin get this type at all? (Their own on/off choice is separate.) */
export const canReceive = (admin: PermissionSubject, type: PushType) => PUSH_TYPE_INFO[type].needs.every((p) => can(admin, p));

/** Stored JSON → full prefs (unknown keys dropped, missing ones = default). */
export function parsePrefs(json: string | null | undefined): NotificationPrefs {
  const out = { ...DEFAULT_NOTIFICATION_PREFS };
  try {
    const raw = json ? (JSON.parse(json) as Record<string, unknown>) : {};
    for (const t of PUSH_TYPES) if (typeof raw[t] === "boolean") out[t] = raw[t];
  } catch {}
  return out;
}

/**
 * What the store tells the admin Worker (service binding RPC `Notifier.storeEvent`).
 * Only ids: the admin reads everything else from the database itself.
 */
export type StoreNotifyEvent =
  | { kind: "order_placed"; orderNo: string }
  | { kind: "cancel_requested"; orderNo: string }
  | { kind: "contact_message"; id: number };

/** A courier problem worth a push (core/src/couriers/booking.ts → CourierContext.onProblem). */
export interface CourierProblem {
  orderNo: string;
  /** "Booking failed: …", "Delivery failed", "Returned"… */
  problem: string;
  provider?: string | null;
}

/** The push message the service worker shows. */
export interface PushMessage {
  title: string;
  body: string;
  /** Path inside the admin to open on click, e.g. /orders/CBF-7K2Q. */
  url: string;
  /** Same tag = replaces the earlier notification on the device. */
  tag: string;
}

/** Only real push services: a subscription can't make us POST to any other host. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
export function pushEndpointAllowed(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}
