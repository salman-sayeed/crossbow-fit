import { DEFAULT_SETTINGS, type Settings, type SettingsPatch, settingsSchema } from "../schema/settings.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso, parseJson } from "./client.ts";

/**
 * The settings document. If none is saved yet, returns defaults with the
 * store closed. Includes blockedPhones: never send this whole object to a browser.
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
export type PublicSettings = Omit<Settings, "blockedPhones">;

export async function getPublicSettings(db: Database): Promise<PublicSettings> {
  const { blockedPhones: _hidden, ...rest } = await getSettings(db);
  return rest;
}

// ---- admin ----

/** Merge a validated patch into the current settings and save. Logged. */
export async function updateSettings(db: Database, patch: SettingsPatch, actor: Actor): Promise<Settings> {
  const before = await getSettings(db);
  const next = settingsSchema.parse({ ...before, ...patch });
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        "INSERT INTO settings (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
      )
      .bind(JSON.stringify(next), at),
    logStatement(db, actor, { action: "settings.update", target: "settings", before, after: next }, at),
  ]);
  return next;
}
