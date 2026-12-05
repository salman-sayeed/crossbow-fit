// Pathao Courier Merchant API (sandbox https://courier-api-sandbox.pathao.com, live https://api-hermes.pathao.com).
// OAuth password grant; the token is kept in D1 (courier_tokens), refreshed before it expires, re-issued with the
// password if the refresh fails. No webhook: status is polled (/orders/{id}/info). No cancel / return / exchange API.
import type { CourierToken } from "../db/courierTokens.ts";
import { type CourierResult, type FetchFn, courierRequest, fail, toTaka } from "./request.ts";
import { type CourierEvent, type CourierProvider, NO_CAPABILITIES } from "./types.ts";

export const PATHAO_HOSTS = ["https://api-hermes.pathao.com", "https://courier-api-sandbox.pathao.com"] as const;
/** Renew this long before Pathao says the token expires. */
const RENEW_MS = 24 * 60 * 60 * 1000;

export interface PathaoCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  baseUrl: string;
}
export interface PathaoConfig {
  storeId: string | null;
}
export interface TokenStore {
  get(): Promise<CourierToken | null>;
  save(t: CourierToken): Promise<void>;
  clear(): Promise<void>;
}
export interface PathaoStore {
  id: string;
  name: string;
  address: string;
  active: boolean;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);

/** Pathao status slug → our event name. Known ones become the shared "order.*" names (EVENT_ACTIONS). */
export function pathaoStatusToEvent(slug: string): string {
  const s = slug.trim().toLowerCase().replace(/[\s_]+/g, "-");
  const map: Record<string, string> = {
    picked: "order.picked", delivered: "order.delivered", "partial-delivery": "order.partial-delivery", return: "order.returned",
    returned: "order.returned", "delivery-failed": "order.delivery-failed", "on-hold": "order.delivery-on-hold", hold: "order.delivery-on-hold",
    "payment-invoice": "order.paid", "pickup-failed": "order.pickup-failed", "pickup-cancelled": "order.pickup-cancelled",
  };
  return map[s] ?? `pathao.${s}`;
}

export function pathaoClient(c: PathaoCredentials, tokens: TokenStore, opts: { fetch?: FetchFn; now?: () => Date; timeoutMs?: number } = {}) {
  const base = c.baseUrl.replace(/\/+$/, "");
  const now = () => opts.now?.() ?? new Date();

  async function issue(body: Obj): Promise<CourierResult<CourierToken>> {
    const r = await courierRequest(`${base}/aladdin/api/v1/issue-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: c.clientId, client_secret: c.clientSecret, ...body }),
    }, opts);
    if (!r.ok) return r;
    const o = obj(r.data);
    const access = str(o.access_token);
    const secs = typeof o.expires_in === "number" ? o.expires_in : 3600;
    if (!access) return fail("unauthorized", "Pathao gave no token: check the client id, secret, username and password");
    const t = { accessToken: access, refreshToken: str(o.refresh_token), expiresAt: new Date(now().getTime() + secs * 1000).toISOString() };
    await tokens.save(t);
    return { ok: true, data: t };
  }
  const passwordGrant = () => issue({ grant_type: "password", username: c.username, password: c.password });

  async function token(): Promise<CourierResult<string>> {
    const t = await tokens.get();
    if (t && Date.parse(t.expiresAt) - RENEW_MS > now().getTime()) return { ok: true, data: t.accessToken };
    if (t?.refreshToken) {
      const r = await issue({ grant_type: "refresh_token", refresh_token: t.refreshToken });
      if (r.ok) return { ok: true, data: r.data.accessToken };
      if (r.kind === "timeout" || r.kind === "network" || r.kind === "server_error") return r; // Pathao is down: don't burn the password grant
    }
    const r = await passwordGrant();
    return r.ok ? { ok: true, data: r.data.accessToken } : r;
  }

  /** One API call with the saved token; a 401 re-issues the token once and retries once. */
  async function call(method: "GET" | "POST", path: string, body?: unknown, retried = false): Promise<CourierResult<Obj>> {
    const t = await token();
    if (!t.ok) return t;
    const r = await courierRequest(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${t.data}`, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }, opts);
    if (!r.ok && r.status === 401 && !retried) {
      await tokens.clear();
      return call(method, path, body, true);
    }
    return r.ok ? { ok: true, data: obj(r.data) } : r;
  }

  return {
    call,
    async stores(): Promise<CourierResult<PathaoStore[]>> {
      const r = await call("GET", "/aladdin/api/v1/stores");
      if (!r.ok) return r;
      const list = obj(r.data.data).data;
      if (!Array.isArray(list)) return fail("bad_response", "Unexpected stores response");
      return {
        ok: true,
        data: list.map((s) => {
          const o = obj(s);
          return { id: str(o.store_id) ?? "", name: str(o.store_name) ?? "", address: str(o.store_address) ?? "", active: o.is_active === 1 || o.is_active === true };
        }).filter((s) => s.id),
      };
    },
  };
}

export function pathaoProvider(c: PathaoCredentials, config: PathaoConfig, tokens: TokenStore, opts: { fetch?: FetchFn; now?: () => Date; timeoutMs?: number } = {}): CourierProvider {
  const api = pathaoClient(c, tokens, opts);
  const notSupported = async () => fail<never>("rejected", "Pathao has no API for this: do it in the Pathao panel");
  return {
    id: "pathao",
    label: "Pathao",
    capabilities: { ...NO_CAPABILITIES, book: true, status: true },
    returnPickupWhen: [],

    async book(req) {
      const storeId = Number(config.storeId);
      if (!config.storeId || !Number.isInteger(storeId)) return fail("rejected", "Choose the Pathao pickup store on the Integrations page first");
      const r = await api.call("POST", "/aladdin/api/v1/orders", {
        store_id: storeId,
        merchant_order_id: req.orderNo,
        recipient_name: req.recipientName.slice(0, 100),
        recipient_phone: req.recipientPhone,
        ...(req.recipientAltPhone ? { recipient_secondary_phone: req.recipientAltPhone } : {}),
        recipient_address: req.address.slice(0, 220),
        // city / zone left out: Pathao works them out from the address ("do not send a null value").
        delivery_type: 48,
        item_type: 2,
        ...(req.note ? { special_instruction: req.note.slice(0, 250) } : {}),
        item_quantity: Math.max(req.itemCount, 1),
        item_weight: Math.min(Math.max(req.weightGrams / 1000, 0.5), 10),
        item_description: req.description.slice(0, 250),
        amount_to_collect: req.codAmount,
      });
      if (!r.ok) return r;
      const d = obj(r.data.data);
      const id = str(d.consignment_id);
      return id ? { ok: true, data: { consignmentId: id, trackingCode: id, deliveryFee: toTaka(d.delivery_fee), codFee: null } } : fail("bad_response", "No consignment id in the response");
    },

    cancel: notSupported,
    returnPickup: notSupported,
    exchange: notSupported,

    async getStatus(consignmentId) {
      const r = await api.call("GET", `/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`);
      if (!r.ok) return r;
      const d = obj(r.data.data);
      const slug = str(d.order_status_slug) ?? str(d.order_status);
      if (!slug) return { ok: true, data: null };
      const at = str(d.updated_at);
      // "2024-11-20 15:11:40" is Dhaka time without a zone.
      const iso = at && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(at) ? new Date(`${at.replace(" ", "T")}+06:00`).toISOString() : at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : (opts.now?.() ?? new Date()).toISOString();
      const e: CourierEvent = { consignmentId, orderNo: str(d.merchant_order_id), event: pathaoStatusToEvent(slug), at: iso };
      return { ok: true, data: e };
    },

    resolveLocation: async () => ({ ok: true, data: null }),
    parseWebhook: () => ({ kind: "unauthorized" }),
  };
}
