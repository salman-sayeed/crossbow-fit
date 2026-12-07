// Contact form: POST /api/contact (fetch) and the no-JS form POST on /contact.
// Order of checks: input → honeypot → rate limit (IP, then phone) → Turnstile → database (24 h cap per phone).
import { env } from "cloudflare:workers";
import { createContactMessage } from "@crossbow/core/db/store";
import { contactMessageInput } from "@crossbow/core/schema";
import { clientIp, fieldErrors, underLimit } from "./http.ts";
import { notifyAdmin } from "./notify-admin.ts";
import { verifyTurnstile } from "./turnstile.ts";

export type ContactError = "invalid_input" | "rate_limited" | "turnstile_failed" | "too_many";
export type ContactResult = { ok: true } | { ok: false; error: ContactError; fields?: Record<string, string> };

export const CONTACT_MESSAGES: Record<ContactError, string> = {
  invalid_input: "Please check the highlighted fields.",
  rate_limited: "Too many messages. Please wait a minute and try again.",
  turnstile_failed: "The security check didn't pass. Please try again.",
  too_many: "We already have your messages from today. We'll get back to you soon, or reach us on WhatsApp.",
};
export const CONTACT_STATUS: Record<ContactError, number> = { invalid_input: 400, rate_limited: 429, turnstile_failed: 403, too_many: 429 };

export async function submitContact(request: Request, input: unknown): Promise<ContactResult> {
  // Honeypot first: a filled `website` is a bot. Answer as if it worked and save nothing.
  if (input && typeof input === "object" && "website" in input && (input as { website?: unknown }).website) return { ok: true };
  const parsed = contactMessageInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input", fields: fieldErrors(parsed.error) };
  const ip = clientIp(request);
  if (!(await underLimit(env.CONTACT_LIMITER, `contact:ip:${ip}`))) return { ok: false, error: "rate_limited" };
  if (!(await underLimit(env.CONTACT_LIMITER, `contact:phone:${parsed.data.phone}`))) return { ok: false, error: "rate_limited" };
  if (!(await verifyTurnstile(parsed.data.turnstileToken ?? "", ip))) return { ok: false, error: "turnstile_failed" };
  const { name, phone, topic, message } = parsed.data;
  const saved = await createContactMessage(env.DB, { name, phone, topic, message });
  if (!saved.ok) return { ok: false, error: saved.error };
  notifyAdmin({ kind: "contact_message", id: saved.id });
  return { ok: true };
}

/** "Open now" for the pickup point: Saturday–Thursday 10:00–18:00 Dhaka time (UTC+6, no DST), Friday closed. */
export function pickupOpen(now: Date = new Date()): boolean {
  const dhaka = new Date(now.getTime() + 6 * 3_600_000);
  const day = dhaka.getUTCDay(); // 5 = Friday
  const hour = dhaka.getUTCHours();
  return day !== 5 && hour >= 10 && hour < 18;
}
