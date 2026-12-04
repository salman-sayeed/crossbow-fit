import type { APIRoute } from "astro";
import { CONTACT_MESSAGES, CONTACT_STATUS, submitContact } from "../../lib/contact-form.ts";
import { error, json, readJson } from "../../lib/http.ts";

/**
 * POST /api/contact  { name, phone, topic, message, website (honeypot, empty), turnstileToken }
 * Saves a message for the admin Messages inbox. Errors: invalid_input (with `fields`),
 * rate_limited, turnstile_failed, too_many (3 per phone per 24 h).
 */
export const POST: APIRoute = async ({ request }) => {
  const body = await readJson(request, 4_096);
  if (!body.ok) return body.response;
  const r = await submitContact(request, body.data);
  if (r.ok) return json({ ok: true }, 201);
  return error(CONTACT_STATUS[r.error], r.error, CONTACT_MESSAGES[r.error], r.fields ? { fields: r.fields } : {});
};
