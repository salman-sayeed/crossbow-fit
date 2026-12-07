// Courier credentials come only from this Worker's secrets. A provider with missing secrets is "not configured" and hidden.
import { env } from "cloudflare:workers";
import { CARRYBEE_HOSTS, type CourierContext, PATHAO_HOSTS } from "@crossbow/core/couriers";
import type { CourierProviderId } from "@crossbow/core/constants";
import { notifyCourierProblem } from "@crossbow/core/push";
import { pushInBackground } from "./push.ts";

const val = (v: string | undefined) => (typeof v === "string" && v.trim() ? v.trim() : null);

export function courierContext(e: Partial<Cloudflare.Env> = env): CourierContext {
  const sf = { apiKey: val(e.STEADFAST_API_KEY), secretKey: val(e.STEADFAST_SECRET_KEY) };
  const cb = {
    clientId: val(e.CARRYBEE_CLIENT_ID),
    clientSecret: val(e.CARRYBEE_CLIENT_SECRET),
    clientContext: val(e.CARRYBEE_CLIENT_CONTEXT),
    baseUrl: val(e.CARRYBEE_BASE_URL)?.replace(/\/+$/, "") ?? null,
  };
  // Only Carrybee's two hosts: a typo must not send our keys somewhere else.
  const cbHostOk = !!cb.baseUrl && (CARRYBEE_HOSTS as readonly string[]).includes(cb.baseUrl);
  const pt = {
    clientId: val(e.PATHAO_CLIENT_ID), clientSecret: val(e.PATHAO_CLIENT_SECRET), username: val(e.PATHAO_USERNAME),
    password: val(e.PATHAO_PASSWORD), baseUrl: val(e.PATHAO_BASE_URL)?.replace(/\/+$/, "") ?? null,
  };
  const ptHostOk = !!pt.baseUrl && (PATHAO_HOSTS as readonly string[]).includes(pt.baseUrl);
  return {
    ...(sf.apiKey && sf.secretKey ? { steadfast: { apiKey: sf.apiKey, secretKey: sf.secretKey, webhookToken: val(e.STEADFAST_WEBHOOK_TOKEN) } } : {}),
    ...(pt.clientId && pt.clientSecret && pt.username && pt.password && ptHostOk
      ? { pathao: { clientId: pt.clientId, clientSecret: pt.clientSecret, username: pt.username, password: pt.password, baseUrl: pt.baseUrl! } }
      : {}),
    ...(cb.clientId && cb.clientSecret && cb.clientContext && cbHostOk
      ? {
          carrybee: {
            clientId: cb.clientId, clientSecret: cb.clientSecret, clientContext: cb.clientContext, baseUrl: cb.baseUrl!,
            webhookSecret: val(e.CARRYBEE_WEBHOOK_SECRET), webhookIntegrationId: val(e.CARRYBEE_WEBHOOK_INTEGRATION_ID),
          },
        }
      : {}),
    logShape: import.meta.env.DEV,
    // Courier problems (failed booking, delivery failed, returned…) → push, after the response.
    onProblem: (p) => pushInBackground((cfg) => notifyCourierProblem(env.DB, cfg, p)),
  };
}

export const PROVIDER_LABEL: Record<CourierProviderId, string> = { steadfast: "Steadfast", carrybee: "Carrybee", pathao: "Pathao" };

/** Providers with secrets set, in display order. */
export function configuredProviders(ctx: CourierContext): CourierProviderId[] {
  return [...(ctx.carrybee ? (["carrybee"] as const) : []), ...(ctx.pathao ? (["pathao"] as const) : []), ...(ctx.steadfast ? (["steadfast"] as const) : [])];
}

/** "Sandbox" / "Production" per courier (Steadfast has no sandbox: always production). */
export function providerMode(ctx: CourierContext, id: CourierProviderId): string | null {
  const url = id === "carrybee" ? ctx.carrybee?.baseUrl : id === "pathao" ? ctx.pathao?.baseUrl : ctx.steadfast ? "live" : undefined;
  return url ? (url.includes("sandbox") ? "Sandbox" : "Production") : null;
}
export const carrybeeMode = (ctx: CourierContext) => providerMode(ctx, "carrybee");
export const providerModes = (ctx: CourierContext) => Object.fromEntries((["carrybee", "pathao", "steadfast"] as const).map((id) => [id, providerMode(ctx, id)]));
