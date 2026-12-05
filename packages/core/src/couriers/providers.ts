// Which couriers this Worker can use: the ones with credentials (CourierContext), each switched on/off on the Integrations page.
// Manual entry (courier name + tracking ID on the order page) always works and needs no provider.
import type { CourierProviderId } from "../constants.ts";
import type { Database } from "../db/client.ts";
import { clearCourierToken, getCourierToken, saveCourierToken } from "../db/courierTokens.ts";
import { type CarrybeeConfig, carrybeeProvider } from "./carrybee.ts";
import { type PathaoConfig, type TokenStore, pathaoProvider } from "./pathao.ts";
import type { CourierContext } from "./phoneCheck.ts";
import { steadfastProvider } from "./steadfast.ts";
import type { CourierProvider } from "./types.ts";

export interface ProviderConfigs {
  carrybee?: CarrybeeConfig;
  pathao?: PathaoConfig;
}

export function tokenStore(db: Database, provider: CourierProviderId): TokenStore {
  return { get: () => getCourierToken(db, provider), save: (t) => saveCourierToken(db, provider, t), clear: () => clearCourierToken(db, provider) };
}

/** Every configured provider (credentials present), in display order. `db` holds Pathao's token. */
export function courierProviders(ctx: CourierContext, configs: ProviderConfigs = {}, db?: Database): CourierProvider[] {
  const opts = { fetch: ctx.fetch, now: ctx.now, timeoutMs: ctx.timeoutMs };
  const list: CourierProvider[] = [];
  if (ctx.carrybee) list.push(carrybeeProvider(ctx.carrybee, configs.carrybee ?? { storeId: null }, opts));
  if (ctx.pathao && db) list.push(pathaoProvider(ctx.pathao, configs.pathao ?? { storeId: null }, tokenStore(db, "pathao"), opts));
  if (ctx.steadfast) list.push(steadfastProvider(ctx.steadfast, opts));
  return list;
}
