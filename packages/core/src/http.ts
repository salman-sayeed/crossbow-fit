// Small helpers for API routes in both apps.

import type { z } from "zod";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function error(status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response {
  return json({ ok: false, error: code, message, ...extra }, status);
}

/**
 * Read a small JSON body. Requires content-type application/json, which also
 * means other sites can't post here from a plain HTML form (CSRF).
 */
export async function readJson(request: Request, maxBytes = 16_384): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return { ok: false, response: error(415, "bad_content_type", "Send JSON") };
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes) return { ok: false, response: error(413, "too_large", "Request is too large") };
  const text = await request.text();
  if (text.length > maxBytes) return { ok: false, response: error(413, "too_large", "Request is too large") };
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, response: error(400, "bad_json", "Invalid JSON") };
  }
}

/** zod issues as { "customer.phone": "message" } for showing next to form fields. */
export function fieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".") || "_";
    out[key] ??= issue.message;
  }
  return out;
}

/** Client IP from Cloudflare. Falls back to a fixed key in local dev. */
export function clientIp(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "local";
}

/** True if this IP is under the limit. If the limiter itself fails, allow the request. */
export async function underLimit(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter) return true;
  try {
    return (await limiter.limit({ key })).success;
  } catch (err) {
    console.error("rate limiter failed", err);
    return true;
  }
}

export const tooManyRequests = () =>
  error(429, "rate_limited", "Too many requests. Please wait a minute and try again.");
