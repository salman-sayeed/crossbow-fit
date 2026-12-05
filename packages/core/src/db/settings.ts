import { DEFAULT_SETTINGS, type Settings, type SettingsPatch, settingsSchema } from "../schema/settings.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso, parseJson } from "./client.ts";

/**
 * The settings document. If none is saved yet, returns defaults with the
 * store closed. (Blocked phones live in the blocked_phones table, never in settings.)
 */
export async function getSettings(db: Database): Promise<Settings> {
  const row = await db.prepare(SETTINGS_SQL).first<{ data: string }>();
  return settingsFromRow(row);
}

export const SETTINGS_SQL = "SELECT data FROM settings WHERE id = 1";

/** The settings row (or null) as a validated document; defaults if missing or invalid. */
export function settingsFromRow(row: { data: string } | null | undefined): Settings {
  if (!row) return DEFAULT_SETTINGS;
  const parsed = settingsSchema.safeParse(parseJson(row.data, {}));
  if (!parsed.success) {
    console.error("settings: stored document is invalid, using defaults", parsed.error.issues);
    return DEFAULT_SETTINGS;
  }
  return parsed.data;
}

/** The parts of settings the storefront may show to customers. */
export type PublicSettings = Settings;

export async function getPublicSettings(db: Database): Promise<PublicSettings> {
  return getSettings(db);
}

// ---- admin ----

/**
 * Merge a validated patch into the current settings and save. Logged with the
 * changed fields only, as `action` (e.g. settings.general, settings.homepage).
 */
export async function updateSettings(db: Database, patch: SettingsPatch, actor: Actor, action = "settings.update"): Promise<Settings> {
  const current = await getSettings(db);
  // Only the fields in the patch change; anything left out keeps its saved value.
  const next = settingsSchema.parse(mergePatch(current, patch));
  const keys = Object.keys(patch).filter((k) => patch[k as keyof SettingsPatch] !== undefined) as (keyof Settings)[];
  const pick = (s: Settings) => Object.fromEntries(keys.map((k) => [k, s[k]]));
  const before = pick(current);
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        "INSERT INTO settings (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
      )
      .bind(JSON.stringify(next), at),
    logStatement(db, actor, { action, target: "settings", before, after: pick(next) }, at),
  ]);
  return next;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep merge: nested objects field by field, arrays and values replaced, undefined ignored. */
export function mergePatch<T>(current: T, patch: unknown): T {
  if (!isPlainObject(current) || !isPlainObject(patch)) return (patch === undefined ? current : patch) as T;
  const out: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) out[k] = mergePatch(current[k], v);
  return out as T;
}

export interface SettingsChange {
  at: string;
  by: string | null;
}

/**
 * Newest change per action ("last changed by X at time" on each settings tab).
 * One indexed lookup per action (activity_logs_action), in one batch.
 */
export async function getLastChanges(db: Database, actions: readonly string[]): Promise<Record<string, SettingsChange | null>> {
  if (!actions.length) return {};
  const res = await db.batch(
    actions.map((a) =>
      db
        .prepare(
          `SELECT l.at, a.name FROM activity_logs l LEFT JOIN admins a ON a.id = l.admin_id
           WHERE l.action = ? ORDER BY l.at DESC LIMIT 1`,
        )
        .bind(a),
    ),
  );
  return Object.fromEntries(
    actions.map((a, i) => {
      const row = res[i]?.results[0] as { at: string; name: string | null } | undefined;
      return [a, row ? { at: row.at, by: row.name } : null];
    }),
  );
}
