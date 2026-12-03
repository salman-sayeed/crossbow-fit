// Cloudflare Turnstile (free bot check) for placing orders and tracking lookups.
// Keys: TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY (see .env.example).
// In `astro dev` with no keys set, Cloudflare's always-pass test keys are used.
// In production, a missing secret rejects every order (fail closed) and logs why.
// TURNSTILE_DISABLED = "true" (wrangler.jsonc vars) switches the check off on
// purpose: no widget on checkout, every order passes, and the log says so.
// Remove that line once the keys are set.

import { env } from "cloudflare:workers";

// https://developers.cloudflare.com/turnstile/troubleshooting/testing/
const TEST_SITE_KEY = "1x00000000000000000000BB"; // always passes, invisible
const TEST_SECRET_KEY = "1x0000000000000000000000000000000AA"; // always passes

const vars = env as unknown as { TURNSTILE_SITE_KEY?: string; TURNSTILE_SECRET_KEY?: string; TURNSTILE_DISABLED?: string };

/** True only when TURNSTILE_DISABLED is exactly "true". Anything else keeps the check on. */
export function turnstileDisabled(): boolean {
  return vars.TURNSTILE_DISABLED === "true";
}

/** Site key for the checkout/track widget; empty when the check is off (the page then loads no widget). */
export function turnstileSiteKey(): string {
  if (turnstileDisabled()) return "";
  return vars.TURNSTILE_SITE_KEY || (import.meta.env.DEV ? TEST_SITE_KEY : "");
}

function secretKey(): string {
  return vars.TURNSTILE_SECRET_KEY || (import.meta.env.DEV ? TEST_SECRET_KEY : "");
}

/** True if Cloudflare accepts the token. Tokens are single-use and valid for 5 minutes. */
export async function verifyTurnstile(token: string, ip: string | null, idempotencyKey?: string): Promise<boolean> {
  if (turnstileDisabled()) {
    console.warn("Turnstile is switched off (TURNSTILE_DISABLED=true): request accepted without a bot check");
    return true;
  }
  const secret = secretKey();
  if (!secret) {
    console.error("TURNSTILE_SECRET_KEY is not set: orders are rejected until it is (wrangler secret put TURNSTILE_SECRET_KEY)");
    return false;
  }
  if (!token || token.length > 2048) return false;
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (ip && ip !== "local") body.append("remoteip", ip);
  // Lets Cloudflare answer a retried check for the same token the same way.
  if (idempotencyKey && /^[0-9a-f-]{36}$/i.test(idempotencyKey)) body.append("idempotency_key", idempotencyKey);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!data.success) console.warn("turnstile rejected", data["error-codes"]);
    return data.success === true;
  } catch (err) {
    console.error("turnstile verify failed", err);
    return false;
  }
}
