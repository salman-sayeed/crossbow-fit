// Courier integrations: on/off switch + circuit breaker per provider (table integration_status).
// One row per provider, primary-key lookups only. Rows are created on first write.
import { BREAKER_FAILURES, BREAKER_OPEN_MS, type CourierProviderId } from "../constants.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso, parseJson } from "./client.ts";

export interface IntegrationRow {
  provider: CourierProviderId;
  enabled: boolean;
  failCount: number;
  disabledUntil: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastOkAt: string | null;
  /** Provider settings, e.g. Carrybee { storeId }. */
  config: Record<string, unknown>;
  /** The default courier in "Send to courier". */
  isDefault: boolean;
}

/** off = switched off by the sysadmin; open = breaker tripped (skip until disabledUntil); closed = call it. */
export type BreakerState = "off" | "open" | "closed";

/** Skip writing a success when the row already says "fine, recently". Saves D1 writes. */
const OK_REFRESH_MS = 10 * 60 * 1000;

type Row = { provider: CourierProviderId; enabled: number; fail_count: number; disabled_until: string | null; last_error: string | null; last_error_at: string | null; last_ok_at: string | null; config: string | null; is_default: number | null };
const toRow = (r: Row): IntegrationRow => ({
  provider: r.provider,
  enabled: r.enabled === 1,
  failCount: r.fail_count,
  disabledUntil: r.disabled_until,
  lastError: r.last_error,
  lastErrorAt: r.last_error_at,
  lastOkAt: r.last_ok_at,
  config: parseJson<Record<string, unknown>>(r.config, {}),
  isDefault: r.is_default === 1,
});

export function defaultIntegrationRow(provider: CourierProviderId): IntegrationRow {
  return { provider, enabled: true, failCount: 0, disabledUntil: null, lastError: null, lastErrorAt: null, lastOkAt: null, config: {}, isDefault: false };
}

export async function getIntegrationRow(db: Database, provider: CourierProviderId): Promise<IntegrationRow> {
  const r = await db.prepare("SELECT * FROM integration_status WHERE provider = ?").bind(provider).first<Row>();
  return r ? toRow(r) : defaultIntegrationRow(provider);
}

export async function listIntegrationRows(db: Database): Promise<IntegrationRow[]> {
  const { results } = await db.prepare("SELECT * FROM integration_status").all<Row>();
  return results.map(toRow);
}

export function breakerState(row: IntegrationRow, now: Date): BreakerState {
  if (!row.enabled) return "off";
  return row.disabledUntil && row.disabledUntil > nowIso(now) ? "open" : "closed";
}

export type CallOutcome = { ok: true } | { ok: false; reason: string; countsAsFailure: boolean; authFailure?: boolean };

/**
 * Record one API call. Success resets the breaker. A provider failure adds 1
 * (an auth failure adds BREAKER_FAILURES: 401/403 never fix themselves);
 * reaching BREAKER_FAILURES opens the breaker for BREAKER_OPEN_MS.
 * A refused request (422 etc.) only updates last_error.
 */
export async function recordIntegrationCall(db: Database, prev: IntegrationRow, outcome: CallOutcome, now = new Date()): Promise<void> {
  const at = nowIso(now);
  if (outcome.ok) {
    const fresh = prev.lastOkAt && now.getTime() - Date.parse(prev.lastOkAt) < OK_REFRESH_MS;
    if (prev.failCount === 0 && !prev.disabledUntil && fresh) return;
    await db
      .prepare(
        `INSERT INTO integration_status (provider, fail_count, disabled_until, last_ok_at, updated_at) VALUES (?, 0, NULL, ?, ?)
         ON CONFLICT (provider) DO UPDATE SET fail_count = 0, disabled_until = NULL, last_ok_at = excluded.last_ok_at, updated_at = excluded.updated_at`,
      )
      .bind(prev.provider, at, at)
      .run();
    return;
  }
  const add = !outcome.countsAsFailure ? 0 : outcome.authFailure ? BREAKER_FAILURES : 1;
  const until = nowIso(new Date(now.getTime() + BREAKER_OPEN_MS));
  const reason = outcome.reason.slice(0, 200);
  await db
    .prepare(
      `INSERT INTO integration_status (provider, fail_count, disabled_until, last_error, last_error_at, updated_at)
       VALUES (?1, ?2, CASE WHEN ?2 >= ?3 THEN ?4 END, ?5, ?6, ?6)
       ON CONFLICT (provider) DO UPDATE SET
         fail_count = integration_status.fail_count + ?2,
         disabled_until = CASE WHEN ?2 > 0 AND integration_status.fail_count + ?2 >= ?3 THEN ?4 ELSE integration_status.disabled_until END,
         last_error = ?5, last_error_at = ?6, updated_at = ?6`,
    )
    .bind(prev.provider, add, BREAKER_FAILURES, until, reason, at)
    .run();
}

/** Sysadmin switch on the Integrations page. Logged integration.enable / integration.disable. */
export async function setIntegrationEnabled(db: Database, actor: Actor, provider: CourierProviderId, enabled: boolean): Promise<void> {
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO integration_status (provider, enabled, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (provider) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
      )
      .bind(provider, enabled ? 1 : 0, at),
    logStatement(db, actor, { action: enabled ? "integration.enable" : "integration.disable", target: `integration:${provider}` }, at),
  ]);
}

/** Provider settings (Integrations page), replaced whole. Logged integration.config. */
export async function setIntegrationConfig(db: Database, actor: Actor, provider: CourierProviderId, config: Record<string, unknown>): Promise<void> {
  const at = nowIso();
  const before = (await getIntegrationRow(db, provider)).config;
  await db.batch([
    db
      .prepare(
        `INSERT INTO integration_status (provider, config, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (provider) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at`,
      )
      .bind(provider, JSON.stringify(config), at),
    logStatement(db, actor, { action: "integration.config", target: `integration:${provider}`, before, after: config }, at),
  ]);
}

/** The courier preselected in "Send to courier" (null = none). Logged integration.default. */
export async function setDefaultCourier(db: Database, actor: Actor, provider: CourierProviderId | null): Promise<void> {
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE integration_status SET is_default = 0, updated_at = ? WHERE is_default = 1").bind(at),
    ...(provider
      ? [
          db
            .prepare(
              `INSERT INTO integration_status (provider, is_default, updated_at) VALUES (?, 1, ?)
               ON CONFLICT (provider) DO UPDATE SET is_default = 1, updated_at = excluded.updated_at`,
            )
            .bind(provider, at),
        ]
      : []),
    logStatement(db, actor, { action: "integration.default", target: `integration:${provider ?? "none"}`, after: { provider } }, at),
  ]);
}
