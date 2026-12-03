import type { AttachSizeChartInput, SizeChartInput, SizeChartRows } from "../schema/sizeChart.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso, parseJson, placeholders } from "./client.ts";

export interface SizeChart {
  id: number;
  name: string;
  imageKey: string | null;
  note: string | null;
  rows: SizeChartRows | null;
}

export interface SizeChartRow {
  id: number;
  name: string;
  image_key: string | null;
  note: string | null;
  rows_json: string | null;
}

export const toSizeChart = (r: SizeChartRow): SizeChart => ({
  id: r.id,
  name: r.name,
  imageKey: r.image_key,
  note: r.note,
  rows: parseJson<SizeChartRows | null>(r.rows_json, null),
});

/** One chart for the size chart modal, or null. Store-safe (charts are public). */
export async function getSizeChart(db: Database, id: number): Promise<SizeChart | null> {
  const row = await db
    .prepare("SELECT id, name, image_key, note, rows_json FROM size_charts WHERE id = ?")
    .bind(id)
    .first<SizeChartRow>();
  return row ? toSizeChart(row) : null;
}

// ---- admin ----

export type SizeChartWriteResult = { ok: true; id: number } | { ok: false; error: "not_found" };

export async function createSizeChart(db: Database, input: SizeChartInput, actor: Actor): Promise<SizeChartWriteResult> {
  const at = nowIso();
  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT INTO size_charts (name, image_key, note, rows_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(input.name, input.imageKey, input.note, input.rows ? JSON.stringify(input.rows) : null, at, at),
    // last_insert_rowid() is the chart just inserted (same transaction).
    db
      .prepare(
        `INSERT INTO activity_logs (admin_id, action, target, before, after, at)
         VALUES (?, 'size_chart.create', 'size_chart:' || last_insert_rowid(), NULL, ?, ?)`,
      )
      .bind(actor.id, JSON.stringify(input), at),
  ]);
  return { ok: true, id: (insert!.results[0] as { id: number }).id };
}

export async function updateSizeChart(db: Database, id: number, input: SizeChartInput, actor: Actor): Promise<SizeChartWriteResult> {
  const before = await db
    .prepare("SELECT id, name, image_key, note, rows_json FROM size_charts WHERE id = ?")
    .bind(id)
    .first<SizeChartRow>();
  if (!before) return { ok: false, error: "not_found" };
  const at = nowIso();
  await db.batch([
    db
      .prepare("UPDATE size_charts SET name = ?, image_key = ?, note = ?, rows_json = ?, updated_at = ? WHERE id = ?")
      .bind(input.name, input.imageKey, input.note, input.rows ? JSON.stringify(input.rows) : null, at, id),
    logStatement(db, actor, { action: "size_chart.update", target: `size_chart:${id}`, before: toSizeChart(before), after: input }, at),
  ]);
  return { ok: true, id };
}

/** Delete a chart. Products that used it are detached (ON DELETE SET NULL). */
export async function deleteSizeChart(db: Database, id: number, actor: Actor): Promise<SizeChartWriteResult> {
  const before = await db
    .prepare("SELECT id, name, image_key, note, rows_json FROM size_charts WHERE id = ?")
    .bind(id)
    .first<SizeChartRow>();
  if (!before) return { ok: false, error: "not_found" };
  const at = nowIso();
  await db.batch([
    db.prepare("DELETE FROM size_charts WHERE id = ?").bind(id),
    logStatement(db, actor, { action: "size_chart.delete", target: `size_chart:${id}`, before: toSizeChart(before) }, at),
  ]);
  return { ok: true, id };
}

export type AttachSizeChartResult = { ok: true; updated: number } | { ok: false; error: "not_found" };

/**
 * Attach a chart to many products in one UPDATE (chartId null = detach).
 * Product ids that don't exist are skipped; `updated` says how many changed.
 */
export async function attachSizeChart(db: Database, input: AttachSizeChartInput, actor: Actor): Promise<AttachSizeChartResult> {
  if (input.chartId !== null) {
    const chart = await db.prepare("SELECT 1 FROM size_charts WHERE id = ?").bind(input.chartId).first();
    if (!chart) return { ok: false, error: "not_found" };
  }
  const ids = [...new Set(input.productIds)];
  const at = nowIso();
  const [update] = await db.batch([
    db
      .prepare(
        `UPDATE products SET size_chart_id = ?, updated_at = ?
         WHERE id IN (${placeholders(ids.length)}) AND size_chart_id IS NOT ?`,
      )
      .bind(input.chartId, at, ...ids, input.chartId),
    logStatement(
      db,
      actor,
      {
        action: input.chartId === null ? "size_chart.detach" : "size_chart.attach",
        target: input.chartId === null ? "products" : `size_chart:${input.chartId}`,
        after: { chartId: input.chartId, productIds: ids },
      },
      at,
    ),
  ]);
  return { ok: true, updated: update!.meta.changes };
}
