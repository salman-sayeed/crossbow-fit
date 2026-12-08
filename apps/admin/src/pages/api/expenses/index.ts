import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createExpense } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { expenseInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { parseBody } from "../../../lib/route.ts";

/** POST /api/expenses  { date, category, amount, note }  (finance.view) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "finance.view");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, expenseInput, 2_048);
  if (!body.ok) return body.response;
  const r = await createExpense(env.DB, body.data, admin);
  return json({ ok: true, id: r.id }, 201);
};
