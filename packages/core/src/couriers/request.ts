// One courier HTTP call: 4 s timeout, never throws, typed result.
// Errors carry a short reason only (no response bodies: they may hold customer data).
import { COURIER_TIMEOUT_MS } from "../constants.ts";

export type FailKind =
  | "timeout" // no answer in time
  | "network" // DNS, TLS, connection reset
  | "unauthorized" // 401/403: wrong or locked keys. Never retried.
  | "rejected" // 400/404/409/422: the request itself was refused. Never retried.
  | "rate_limited" // 429
  | "server_error" // 5xx
  | "bad_response"; // not JSON, or not the shape we expect

export type CourierResult<T> = { ok: true; data: T } | { ok: false; reason: string; kind: FailKind; status?: number };

export type FetchFn = typeof fetch;

/** Kinds that say nothing about the provider's health (the request was bad), so they don't count toward the breaker. */
export const NOT_A_PROVIDER_FAILURE: readonly FailKind[] = ["rejected"];

export function fail<T = never>(kind: FailKind, reason: string, status?: number): CourierResult<T> {
  return { ok: false, kind, reason, ...(status !== undefined ? { status } : {}) };
}

export async function courierRequest(
  url: string,
  init: RequestInit,
  opts: { fetch?: FetchFn; timeoutMs?: number } = {},
): Promise<CourierResult<unknown>> {
  const doFetch = opts.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? COURIER_TIMEOUT_MS);
  try {
    const res = await doFetch(url, { ...init, signal: controller.signal });
    if (res.status === 401 || res.status === 403) return fail("unauthorized", res.status === 401 ? "HTTP 401: check the API keys" : "HTTP 403: refused (keys or account access)", res.status);
    if (res.status === 429) return fail("rate_limited", "HTTP 429: too many requests", 429);
    if (res.status >= 500) return fail("server_error", `HTTP ${res.status}`, res.status);
    if (res.status >= 400) return fail("rejected", `HTTP ${res.status}${await errorHint(res)}`, res.status);
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      return fail("bad_response", "Response was not JSON", res.status);
    }
    return { ok: true, data };
  } catch (err) {
    if (controller.signal.aborted) return fail("timeout", `No answer in ${(opts.timeoutMs ?? COURIER_TIMEOUT_MS) / 1000}s`);
    return fail("network", err instanceof Error ? err.message.slice(0, 120) : "Network error");
  } finally {
    clearTimeout(timer);
  }
}

/** ": <message> (field, field)" from a JSON error body: the courier's own words and field names, never values. */
async function errorHint(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown; causes?: unknown; errors?: unknown };
    const msg = typeof body.message === "string" ? body.message.slice(0, 120) : "";
    const causes = body.causes ?? body.errors;
    const fields = causes && typeof causes === "object" ? Object.keys(causes).slice(0, 6).join(", ") : "";
    return msg || fields ? `: ${msg}${fields ? ` (${fields})` : ""}` : "";
  } catch {
    return "";
  }
}

/** Constant-time string compare (webhook secrets). */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** "83.46" / 83.46 → 83 whole taka; anything else → null. */
export function toTaka(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}
