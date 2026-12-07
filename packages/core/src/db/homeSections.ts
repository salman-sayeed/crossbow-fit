// Home page builder: the home_sections rows (migration 0028). A tiny table
// (≤ 12 rows), read whole. config is JSON checked by zod per type on every
// write and again on read (a row that no longer parses is treated as hidden).
// Every write is logged (home.*) in the same batch.

import { type HomeSectionType, MAX_HOME_SECTIONS, isBuiltinHomeSection } from "../homeSections.ts";
import { HOME_SECTION_CONFIG, type HomeSectionConfig, type HomeSectionInput } from "../schema/homeSections.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso, parseJson } from "./client.ts";

export type HomeSectionRecord = {
  [K in HomeSectionType]: {
    id: number;
    type: K;
    title: string | null;
    subtitle: string | null;
    /** null = the saved config no longer passes validation (the store skips it). */
    config: HomeSectionConfig[K] | null;
    visible: boolean;
    position: number;
    startsAt: string | null;
    endsAt: string | null;
    isBuiltin: boolean;
    createdAt: string;
    updatedAt: string;
  };
}[HomeSectionType];

export interface HomeSectionRow {
  id: number;
  type: HomeSectionType;
  title: string | null;
  subtitle: string | null;
  config: string;
  visible: number;
  position: number;
  starts_at: string | null;
  ends_at: string | null;
  is_builtin: number;
  created_at: string;
  updated_at: string;
}

/** Whole table in display order (index home_sections_position). */
const COLUMNS = "id, type, title, subtitle, config, visible, position, starts_at, ends_at, is_builtin, created_at, updated_at";
export const HOME_SECTIONS_SQL = `SELECT ${COLUMNS} FROM home_sections ORDER BY position, id`;

export function toHomeSection(r: HomeSectionRow): HomeSectionRecord {
  const parsed = HOME_SECTION_CONFIG[r.type]?.safeParse(parseJson(r.config, {}));
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    subtitle: r.subtitle,
    config: parsed?.success ? parsed.data : null,
    visible: r.visible === 1,
    position: r.position,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    isBuiltin: r.is_builtin === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  } as HomeSectionRecord;
}

export async function listHomeSections(db: Database): Promise<HomeSectionRecord[]> {
  const { results } = await db.prepare(HOME_SECTIONS_SQL).all<HomeSectionRow>();
  return results.map(toHomeSection);
}

const getRow = (db: Database, id: number) => db.prepare(`SELECT ${COLUMNS} FROM home_sections WHERE id = ?`).bind(id).first<HomeSectionRow>();

const errorText = (err: unknown) => (err instanceof Error ? `${err.message} ${String(err.cause ?? "")}` : String(err));

export type HomeSectionWriteResult =
  | { ok: true; section: HomeSectionRecord }
  | { ok: false; error: "not_found" | "too_many" | "builtin" | "type_changed" };

/** Add a custom section at the end (hidden ones count too: 12 rows at most). */
export async function createHomeSection(db: Database, input: HomeSectionInput, actor: Actor): Promise<HomeSectionWriteResult> {
  if (isBuiltinHomeSection(input.type)) return { ok: false, error: "builtin" };
  const n = (await db.prepare("SELECT COUNT(*) AS n FROM home_sections").first<{ n: number }>())?.n ?? 0;
  if (n >= MAX_HOME_SECTIONS) return { ok: false, error: "too_many" };
  const at = nowIso();
  try {
    const [res] = await db.batch([
      db
        .prepare(
          `INSERT INTO home_sections (type, title, subtitle, config, visible, position, starts_at, ends_at, is_builtin, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM home_sections), ?, ?, 0, ?, ?)`,
        )
        .bind(input.type, input.title, input.subtitle, JSON.stringify(input.config), input.visible ? 1 : 0, input.startsAt, input.endsAt, at, at),
      logStatement(db, actor, { action: "home.create", target: "home", after: input }, at),
    ]);
    const row = await getRow(db, res!.meta.last_row_id);
    return { ok: true, section: toHomeSection(row!) };
  } catch (err) {
    if (errorText(err).includes("home_sections_max")) return { ok: false, error: "too_many" };
    throw err;
  }
}

/** Save a section's title, text, config, dates and visibility. The type is fixed. */
export async function updateHomeSection(db: Database, id: number, input: HomeSectionInput, actor: Actor): Promise<HomeSectionWriteResult> {
  const before = await getRow(db, id);
  if (!before) return { ok: false, error: "not_found" };
  if (before.type !== input.type) return { ok: false, error: "type_changed" };
  const at = nowIso();
  await db.batch([
    db
      .prepare("UPDATE home_sections SET title = ?, subtitle = ?, config = ?, visible = ?, starts_at = ?, ends_at = ?, updated_at = ? WHERE id = ?")
      .bind(input.title, input.subtitle, JSON.stringify(input.config), input.visible ? 1 : 0, input.startsAt, input.endsAt, at, id),
    logStatement(db, actor, { action: "home.update", target: `home:${id}`, before: toHomeSection(before), after: input }, at),
  ]);
  return { ok: true, section: toHomeSection((await getRow(db, id))!) };
}

/** Show / hide (the row's toggle saves at once). */
export async function setHomeSectionVisible(db: Database, id: number, visible: boolean, actor: Actor): Promise<{ ok: boolean }> {
  const before = await getRow(db, id);
  if (!before) return { ok: false };
  if ((before.visible === 1) === visible) return { ok: true };
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE home_sections SET visible = ?, updated_at = ? WHERE id = ?").bind(visible ? 1 : 0, at, id),
    logStatement(db, actor, { action: "home.visible", target: `home:${id}`, before: { visible: !visible }, after: { visible } }, at),
  ]);
  return { ok: true };
}

/** Delete a custom section (built-ins can only be hidden; a trigger refuses it too). */
export async function deleteHomeSection(db: Database, id: number, actor: Actor): Promise<{ ok: true } | { ok: false; error: "not_found" | "builtin" }> {
  const before = await getRow(db, id);
  if (!before) return { ok: false, error: "not_found" };
  if (before.is_builtin === 1) return { ok: false, error: "builtin" };
  await db.batch([
    db.prepare("DELETE FROM home_sections WHERE id = ?").bind(id),
    logStatement(db, actor, { action: "home.delete", target: `home:${id}`, before: toHomeSection(before) }),
  ]);
  return { ok: true };
}

/** New order of every section except the hero (which stays first). `ids` must be exactly those sections. */
export async function reorderHomeSections(db: Database, ids: number[], actor: Actor): Promise<{ ok: true } | { ok: false; error: "list_changed" }> {
  const current = (await listHomeSections(db)).filter((s) => s.type !== "hero");
  const known = new Set(current.map((s) => s.id));
  if (ids.length !== known.size || ids.some((id) => !known.has(id))) return { ok: false, error: "list_changed" };
  const at = nowIso();
  await db.batch([
    ...ids.map((id, i) => db.prepare("UPDATE home_sections SET position = ? WHERE id = ? AND position <> ?").bind(i + 1, id, i + 1)),
    logStatement(db, actor, { action: "home.reorder", target: "home", before: current.map((s) => s.id), after: ids }, at),
  ]);
  return { ok: true };
}
