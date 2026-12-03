// Cloudflare Turnstile (free bot check) for placing orders.
// Keys: TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY (see .env.example).
// In `astro dev` with no keys set, Cloudflare's always-pass test keys are used.
// In production, a missing secret rejects every order (fail closed) and logs why.

import { env } from "cloudflare:workers";

// https://developers.cloudflare.com/turnstile/troubleshooting/testing/
const TEST_SITE_KEY = "1x00000000000000000000BB"; // always passes, invisible
const TEST_SECRET_KEY = "1x0000000000000000000000000000000AA"; // always passes

const vars = env as unknown as { TURNSTILE_SITE_KEY?: string; TURNSTILE_SECRET_KEY?: string };

export function turnstileSiteKey(): string {
  return vars.TURNSTILE_SITE_KEY || (import.meta.env.DEV ? TEST_SITE_KEY : "");
}

function secretKey(): string {
  return vars.TURNSTILE_SECRET_KEY || (import.meta.env.DEV ? TEST_SECRET_KEY : "");
}

/** True if Cloudflare accepts the token. Tokens are single-use and valid for 5 minutes. */
export async function verifyTurnstile(token: string, ip: string | null, idempotencyKey?: string): Promise<boolean> {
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
