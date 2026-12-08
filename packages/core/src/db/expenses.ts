// Expenses (finance.view: sysadmin + admins). Small table; every query is a range on
// the expenses_date index.
import { DEFAULT_CURRENCY, type ExpenseCategory } from "../constants.ts";
import type { ExpenseInput } from "../schema/finance.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso } from "./client.ts";

export interface Expense {
  id: number;
  date: string;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  note: string;
  createdBy: number | null;
  createdByName: string | null;
}

/** "2026-12" → ["2026-12-01", "2027-01-01"): first day inclusive, next month's first day exclusive. */
export function monthBounds(month: string): [string, string] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return [`${month}-01`, `${next}-01`];
}

/** Months back from `month` (inclusive), oldest first: monthsBack("2026-03", 3) = 2026-01..03. */
export function monthsBack(month: string, n: number): string[] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const t = y * 12 + (m - 1) - (n - 1 - i);
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  });
}

export interface ExpenseMonth {
  month: string;
  expenses: Expense[];
  total: number;
  byCategory: { category: ExpenseCategory; total: number }[];
  /** Totals of the 12 months up to `month`, oldest first (0 for empty months). */
  monthly: { month: string; total: number }[];
}

/**
 * One month of expenses (optionally one category) + its per-category totals + the
 * 12-month totals, in one batch. A month is a few dozen rows; capped at 1,000.
 */
export async function listExpenses(db: Database, q: { month: string; category?: ExpenseCategory }): Promise<ExpenseMonth> {
  const [from, to] = monthBounds(q.month);
  const months = monthsBack(q.month, 12);
  const yearFrom = `${months[0]}-01`;
  const cat = q.category ? " AND e.category = ?" : "";
  const catParams = q.category ? [q.category] : [];
  const [list, byCat, monthly] = await db.batch([
    db
      .prepare(
        `SELECT e.id, e.date, e.category, e.amount, e.currency, e.note, e.created_by, a.name AS created_by_name
         FROM expenses e LEFT JOIN admins a ON a.id = e.created_by
         WHERE e.date >= ? AND e.date < ?${cat} ORDER BY e.date DESC, e.id DESC LIMIT 1000`,
      )
      .bind(from, to, ...catParams),
    db.prepare("SELECT category, SUM(amount) AS total FROM expenses WHERE date >= ? AND date < ? GROUP BY category ORDER BY total DESC").bind(from, to),
    db
      .prepare(`SELECT substr(date, 1, 7) AS month, SUM(amount) AS total FROM expenses e WHERE date >= ? AND date < ?${cat} GROUP BY month`)
      .bind(yearFrom, to, ...catParams),
  ]);
  const expenses = ((list?.results ?? []) as {
    id: number; date: string; category: ExpenseCategory; amount: number; currency: string; note: string; created_by: number | null; created_by_name: string | null;
  }[]).map((r) => ({ id: r.id, date: r.date, category: r.category, amount: r.amount, currency: r.currency, note: r.note, createdBy: r.created_by, createdByName: r.created_by_name }));
  const totals = new Map(((monthly?.results ?? []) as { month: string; total: number }[]).map((r) => [r.month, r.total]));
  const byCategory = (byCat?.results ?? []) as { category: ExpenseCategory; total: number }[];
  return {
    month: q.month,
    expenses,
    total: totals.get(q.month) ?? 0,
    byCategory,
    monthly: months.map((month) => ({ month, total: totals.get(month) ?? 0 })),
  };
}

/** Sum of expenses on Dhaka days fromDay..toDay (inclusive), for the Profit report. */
export function expensesTotalStatement(db: Database, fromDay: string, toDay: string): D1PreparedStatement {
  return db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE date >= ? AND date <= ?").bind(fromDay, toDay);
}

export async function createExpense(db: Database, input: ExpenseInput, actor: Actor): Promise<{ ok: true; id: number }> {
  const at = nowIso();
  const [res] = await db.batch([
    db
      .prepare("INSERT INTO expenses (date, category, amount, currency, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
      .bind(input.date, input.category, input.amount, DEFAULT_CURRENCY, input.note, actor.id, at, at),
    logStatement(db, actor, { action: "expense.create", target: "expenses", after: input }, at),
  ]);
  return { ok: true, id: (res?.results[0] as { id: number }).id };
}

const BEFORE = "SELECT date, category, amount, note FROM expenses WHERE id = ?";

export async function updateExpense(db: Database, id: number, input: ExpenseInput, actor: Actor): Promise<{ ok: boolean }> {
  const before = await db.prepare(BEFORE).bind(id).first();
  if (!before) return { ok: false };
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE expenses SET date = ?, category = ?, amount = ?, note = ?, updated_at = ? WHERE id = ?").bind(input.date, input.category, input.amount, input.note, at, id),
    logStatement(db, actor, { action: "expense.update", target: `expense:${id}`, before, after: input }, at),
  ]);
  return { ok: true };
}

/** Deletes the row; the activity log keeps what it was. */
export async function deleteExpense(db: Database, id: number, actor: Actor): Promise<{ ok: boolean }> {
  const before = await db.prepare(BEFORE).bind(id).first();
  if (!before) return { ok: false };
  const at = nowIso();
  await db.batch([
    db.prepare("DELETE FROM expenses WHERE id = ?").bind(id),
    logStatement(db, actor, { action: "expense.delete", target: `expense:${id}`, before }, at),
  ]);
  return { ok: true };
}
