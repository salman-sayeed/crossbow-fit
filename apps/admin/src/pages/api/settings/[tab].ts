import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { updateSettings } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { SETTINGS_TABS, type SettingsTab } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { parseBody } from "../../../lib/route.ts";

/**
 * POST /api/settings/general | contact | delivery | payments  (the tab's fields, all of them)
 * general/contact: settings.edit; delivery: settings.delivery; payments: settings.payments (sysadmin).
 * Logged as settings.<tab> with the changed fields only.
 */
export const POST: APIRoute = async (ctx) => {
  const tab = ctx.params.tab ?? "";
  if (!Object.hasOwn(SETTINGS_TABS, tab)) return error(404, "not_found", "Unknown settings tab.");
  const def = SETTINGS_TABS[tab as SettingsTab];
  const admin = requirePermission(ctx, def.permission);
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, def.input, 16_384);
  if (!body.ok) return body.response;
  await updateSettings(env.DB, body.data, admin, `settings.${tab}`);
  return json({ ok: true });
};
