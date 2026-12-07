// Phone check: our order history + every configured courier's history, cached 72 h.
// Called by admin only (Customers lookup, order Re-check, the 5-minute cron).
import { type CourierProviderId, PHONE_CHECK_BATCH } from "../constants.ts";
import { getCustomerHistory } from "../db/customers.ts";
import { type IntegrationRow, breakerState, getIntegrationRow, recordIntegrationCall } from "../db/integrations.ts";
import { getLatestPhoneCheck, listPhonesNeedingCheck, savePhoneCheck } from "../db/phoneChecks.ts";
import type { Database } from "../db/client.ts";
import { normalizeBdPhone } from "../utils/phone.ts";
import { type CourierResult, type FailKind, type FetchFn, NOT_A_PROVIDER_FAILURE } from "./request.ts";
import { type CourierPhoneResult, type PhoneCheckResults, type PhoneRisk, combineRisk } from "./risk.ts";
import { type CarrybeeCredentials, carrybeeClient } from "./carrybee.ts";
import { type PathaoCredentials, pathaoClient } from "./pathao.ts";
import { tokenStore } from "./providers.ts";
import { type SteadfastCredentials, steadfastBalance, steadfastCheckPhone } from "./steadfast.ts";
import type { CourierProblem } from "../notifications.ts";

/** What the admin Worker passes in: credentials from its secrets (a missing provider = not configured). */
export interface CourierContext {
  steadfast?: SteadfastCredentials;
  carrybee?: CarrybeeCredentials;
  pathao?: PathaoCredentials;
  fetch?: FetchFn;
  /** Print the fraud_check response shape once (dev). */
  logShape?: boolean;
  /** Tests only: a shorter timeout than COURIER_TIMEOUT_MS. */
  timeoutMs?: number;
  now?: () => Date;
  /** Called (never awaited) on a failed booking or a courier problem event; the admin sends a push. */
  onProblem?: (p: CourierProblem) => void;
}

export interface PhoneCheck {
  phone: string;
  checkedAt: string;
  results: PhoneCheckResults;
  risk: PhoneRisk;
  /** false = a courier failed for a passing reason (timeout, 5xx, breaker open): not cached, the cron tries again. */
  cached: boolean;
}

/** Providers that can check a phone and have credentials. */
const TRANSIENT: readonly FailKind[] = ["timeout", "network", "server_error", "rate_limited"];

/** Run one provider call through the breaker and record the outcome. */
export async function guardedCall<T>(
  db: Database,
  row: IntegrationRow,
  call: () => Promise<CourierResult<T>>,
  now: Date,
  { bypassBreaker = false } = {},
): Promise<CourierResult<T> | { ok: false; kind: "breaker_open"; reason: string }> {
  if (!bypassBreaker && breakerState(row, now) === "open") return { ok: false, kind: "breaker_open", reason: "Paused after repeated failures" };
  let r: CourierResult<T>;
  try {
    r = await call();
  } catch (err) {
    r = { ok: false, kind: "network", reason: err instanceof Error ? err.message.slice(0, 120) : "Unexpected error" };
  }
  try {
    await recordIntegrationCall(
      db,
      row,
      r.ok ? { ok: true } : { ok: false, reason: r.reason, countsAsFailure: !NOT_A_PROVIDER_FAILURE.includes(r.kind), authFailure: r.kind === "unauthorized" },
      now,
    );
  } catch (err) {
    console.error("integration status write failed", err);
  }
  return r;
}

/** Cached result (younger than 72 h) unless `force`, else a fresh check. null = not a valid BD number. */
export async function checkPhone(db: Database, ctx: CourierContext, phoneInput: string, { force = false } = {}): Promise<PhoneCheck | null> {
  const phone = normalizeBdPhone(phoneInput);
  if (!phone) return null;
  const now = ctx.now?.() ?? new Date();
  if (!force) {
    const hit = await getLatestPhoneCheck<PhoneCheckResults, PhoneRisk>(db, phone, now);
    if (hit) return { phone, checkedAt: hit.checkedAt, results: hit.results, risk: hit.combined, cached: true };
  }

  const history = (await getCustomerHistory(db, phone))!;
  const results: PhoneCheckResults = {
    own: { total: history.total, delivered: history.delivered, returned: history.returned, cancelled: history.cancelled, unreachable: history.unreachable, blocked: !!history.blocked },
    couriers: {},
  };
  let transient = false;
  if (ctx.steadfast) {
    const creds = ctx.steadfast;
    const row = await getIntegrationRow(db, "steadfast");
    if (breakerState(row, now) !== "off") {
      const r = await guardedCall(db, row, () => steadfastCheckPhone(creds, phone, { fetch: ctx.fetch, logShape: ctx.logShape }), now);
      results.couriers.steadfast = r.ok ? { ok: true, stats: r.data } : ({ ok: false, reason: r.reason } satisfies CourierPhoneResult);
      if (!r.ok && (r.kind === "breaker_open" || TRANSIENT.includes(r.kind))) transient = true;
    }
  }

  const risk = combineRisk(results);
  const checkedAt = now.toISOString();
  if (!transient) await savePhoneCheck(db, phone, results, risk, checkedAt);
  return { phone, checkedAt, results, risk, cached: !transient };
}

/** Cron (every 5 min): check the phones of `placed` orders that have no fresh check. Stops when the courier breaker opens. */
export async function runPendingPhoneChecks(db: Database, ctx: CourierContext, limit = PHONE_CHECK_BATCH): Promise<{ checked: number; failed: number }> {
  const phones = await listPhonesNeedingCheck(db, limit, ctx.now?.() ?? new Date());
  let checked = 0;
  let failed = 0;
  for (const phone of phones) {
    const r = await checkPhone(db, ctx, phone, { force: true });
    if (r?.cached) checked++;
    else {
      failed++;
      // A courier is failing: leave the rest for the next run instead of piling on.
      if (ctx.steadfast && breakerState(await getIntegrationRow(db, "steadfast"), ctx.now?.() ?? new Date()) === "open") break;
    }
  }
  return { checked, failed };
}

/** "Test connection" on the Integrations page: bypasses the breaker; success closes it. */
export async function testCourierConnection(db: Database, ctx: CourierContext, provider: CourierProviderId): Promise<{ ok: true; detail: string } | { ok: false; reason: string }> {
  const now = ctx.now?.() ?? new Date();
  if (provider === "steadfast" && ctx.steadfast) {
    const creds = ctx.steadfast;
    const row = await getIntegrationRow(db, provider);
    const r = await guardedCall(db, row, () => steadfastBalance(creds, { fetch: ctx.fetch }), now, { bypassBreaker: true });
    return r.ok ? { ok: true, detail: r.data.balance === null ? "Keys accepted." : `Keys accepted. Balance: ${r.data.balance}` } : { ok: false, reason: r.reason };
  }
  if (provider === "carrybee" && ctx.carrybee) {
    const c = carrybeeClient(ctx.carrybee, { fetch: ctx.fetch });
    const row = await getIntegrationRow(db, provider);
    const r = await guardedCall(db, row, () => c.cities(), now, { bypassBreaker: true });
    return r.ok ? { ok: true, detail: `Keys accepted (${ctx.carrybee.baseUrl.includes("sandbox") ? "sandbox" : "production"}). ${r.data.length} cities.` } : { ok: false, reason: r.reason };
  }
  if (provider === "pathao" && ctx.pathao) {
    const c = pathaoClient(ctx.pathao, tokenStore(db, "pathao"), { fetch: ctx.fetch, now: ctx.now });
    const row = await getIntegrationRow(db, provider);
    const r = await guardedCall(db, row, () => c.stores(), now, { bypassBreaker: true });
    return r.ok ? { ok: true, detail: `Keys accepted (${ctx.pathao.baseUrl.includes("sandbox") ? "sandbox" : "production"}). ${r.data.length} pickup stores.` } : { ok: false, reason: r.reason };
  }
  return { ok: false, reason: "Not configured" };
}
