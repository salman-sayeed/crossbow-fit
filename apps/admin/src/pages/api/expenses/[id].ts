import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteExpense, updateExpense } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { expenseInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { intParam, parseBody } from "../../../lib/route.ts";

const notFound = () => error(404, "not_found", "Expense not found (deleted meanwhile?).");

/** PUT /api/expenses/7  ExpenseInput  (finance.view) */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "finance.view");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, expenseInput, 2_048);
  if (!body.ok) return body.response;
  const r = id ? await updateExpense(env.DB, id, body.data, admin) : { ok: false };
  return r.ok ? json({ ok: true }) : notFound();
};

/** DELETE /api/expenses/7  (finance.view). The activity log keeps a copy. */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "finance.view");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const r = id ? await deleteExpense(env.DB, id, admin) : { ok: false };
  return r.ok ? json({ ok: true }) : notFound();
};
