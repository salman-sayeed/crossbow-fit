// Carrybee (https://developers.carrybee.com, sandbox https://sandbox.carrybee.com). Docs: merchant panel → API docs.
// Headers Client-ID / Client-Secret / Client-Context on every call. Errors: { error: true, message, causes? }.
import { type CourierResult, type FetchFn, courierRequest, fail, safeEqual, toTaka } from "./request.ts";
import { type CourierEvent, type CourierProvider, NO_CAPABILITIES, type WebhookParse } from "./types.ts";

export const CARRYBEE_HOSTS = ["https://developers.carrybee.com", "https://sandbox.carrybee.com"] as const;

export interface CarrybeeCredentials {
  clientId: string;
  clientSecret: string;
  clientContext: string;
  baseUrl: string;
  /** Carrybee sends this in X-CB-Webhook-Integration-Header (we chose it in their Webhook form). */
  webhookSecret: string | null;
  /** The value Carrybee wants back in that header (shown on their Webhook page). */
  webhookIntegrationId: string | null;
}

export interface CarrybeeConfig {
  /** Pickup store, chosen on the Integrations page. */
  storeId: string | null;
}

export interface CarrybeeStore {
  id: string;
  name: string;
  address: string;
  active: boolean;
  approved: boolean;
  defaultPickup: boolean;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
const cut = (s: string | null | undefined, max: number) => (s ? s.slice(0, max) : undefined);

export function carrybeeClient(c: CarrybeeCredentials, opts: { fetch?: FetchFn; timeoutMs?: number } = {}) {
  const base = c.baseUrl.replace(/\/+$/, "");
  const call = async (method: "GET" | "POST", path: string, body?: unknown): Promise<CourierResult<Obj>> => {
    const r = await courierRequest(
      `${base}${path}`,
      {
        method,
        headers: {
          "Client-ID": c.clientId,
          "Client-Secret": c.clientSecret,
          "Client-Context": c.clientContext,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      opts,
    );
    if (!r.ok) return r;
    const o = obj(r.data);
    if (o.error === true) return fail("rejected", typeof o.message === "string" ? o.message.slice(0, 160) : "Carrybee refused the request");
    return { ok: true, data: o };
  };
  const data = (o: Obj) => obj(o.data);

  return {
    async stores(): Promise<CourierResult<CarrybeeStore[]>> {
      const r = await call("GET", "/api/v2/stores");
      if (!r.ok) return r;
      const list = data(r.data).stores;
      if (!Array.isArray(list)) return fail("bad_response", "Unexpected stores response");
      return {
        ok: true,
        data: list.map((s) => {
          const o = obj(s);
          return { id: str(o.id) ?? "", name: str(o.name) ?? "", address: str(o.address) ?? "", active: o.is_active === true, approved: o.is_approved === true, defaultPickup: o.is_default_pickup_store === true };
        }).filter((s) => s.id),
      };
    },
    async cities(): Promise<CourierResult<{ id: number; name: string }[]>> {
      return listOf(await call("GET", "/api/v2/cities"), "cities");
    },
    async zones(cityId: number): Promise<CourierResult<{ id: number; name: string }[]>> {
      return listOf(await call("GET", `/api/v2/cities/${cityId}/zones`), "zones");
    },
    async areas(cityId: number, zoneId: number): Promise<CourierResult<{ id: number; name: string }[]>> {
      return listOf(await call("GET", `/api/v2/cities/${cityId}/zones/${zoneId}/areas`), "areas");
    },
    call,
  };

  function listOf(r: CourierResult<Obj>, key: string): CourierResult<{ id: number; name: string }[]> {
    if (!r.ok) return r;
    const list = data(r.data)[key];
    if (!Array.isArray(list)) return fail("bad_response", `Unexpected ${key} response`);
    return { ok: true, data: list.map((x) => ({ id: int(obj(x).id) ?? 0, name: str(obj(x).name) ?? "" })).filter((x) => x.id > 0) };
  }
}

/** Webhook / details body → our event. Carrybee event names are kept as they are ("order.delivered"). */
export function carrybeeEvent(o: Obj): CourierEvent | null {
  const consignmentId = str(o.consignment_id);
  const event = str(o.event);
  if (!consignmentId || !event) return null;
  const at = str(o.timestamptz) ?? str(o.updated_at);
  return {
    consignmentId,
    orderNo: str(o.merchant_order_id),
    event,
    at: at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : new Date().toISOString(),
    ...(int(o.attempt) !== null ? { attempt: int(o.attempt)! } : {}),
    ...(str(o.reason) ?? str(o.remarks) ? { reason: (str(o.reason) ?? str(o.remarks))!.slice(0, 160) } : {}),
    ...(toTaka(o.collected_amount) !== null ? { collectedAmount: toTaka(o.collected_amount)! } : {}),
  };
}

/** "Partial Delivery" / "returned_to_merchant" (details transfer_status) → "order.partial-delivery". */
export function carrybeeStatusToEvent(status: string): string {
  return `order.${status.trim().toLowerCase().replace(/[\s_]+/g, "-")}`;
}

export function carrybeeProvider(c: CarrybeeCredentials, config: CarrybeeConfig, opts: { fetch?: FetchFn; timeoutMs?: number } = {}): CourierProvider {
  const api = carrybeeClient(c, opts);
  const booking = (o: Obj) => {
    const d = obj(obj(o.data).order);
    const id = str(d.consignment_id);
    return id ? { ok: true as const, data: { consignmentId: id, trackingCode: id, deliveryFee: toTaka(d.delivery_fee), codFee: toTaka(d.cod_fee) } } : fail<never>("bad_response", "No consignment id in the response");
  };
  return {
    id: "carrybee",
    label: "Carrybee",
    capabilities: { ...NO_CAPABILITIES, book: true, cancel: true, status: true, webhook: true, returnPickup: true, exchange: true, locations: true },
    returnPickupWhen: ["delivered"],

    async book(req) {
      if (!config.storeId) return fail("rejected", "Choose the Carrybee pickup store on the Integrations page first");
      const r = await api.call("POST", "/api/v2/orders", {
        store_id: config.storeId,
        merchant_order_id: req.orderNo,
        delivery_type: 1,
        product_type: 1,
        recipient_phone: req.recipientPhone,
        ...(req.recipientAltPhone ? { recipient_secendary_phone: req.recipientAltPhone } : {}), // sic: Carrybee's spelling
        recipient_name: req.recipientName.slice(0, 99),
        recipient_address: req.address.slice(0, 200),
        ...(req.location ? { city_id: req.location.cityId, zone_id: req.location.zoneId, ...(req.location.areaId ? { area_id: req.location.areaId } : {}) } : {}),
        special_instruction: cut(req.note, 254),
        product_description: cut(req.description, 254),
        item_weight: Math.min(Math.max(Math.round(req.weightGrams), 1), 25_000),
        item_quantity: Math.min(Math.max(req.itemCount, 1), 200),
        collectable_amount: req.codAmount,
      });
      return r.ok ? booking(r.data) : r;
    },

    async cancel(consignmentId, reason) {
      const r = await api.call("POST", `/api/v2/orders/${encodeURIComponent(consignmentId)}/cancel`, { cancellation_reason: reason.slice(0, 199) });
      return r.ok ? { ok: true, data: null } : r;
    },

    async getStatus(consignmentId) {
      const r = await api.call("GET", `/api/v2/orders/${encodeURIComponent(consignmentId)}/details`);
      if (!r.ok) return r;
      const d = obj(r.data.data);
      const status = str(d.transfer_status);
      return { ok: true, data: status ? carrybeeEvent({ ...d, event: carrybeeStatusToEvent(status), consignment_id: str(d.consignment_id) ?? consignmentId }) : null };
    },

    async returnPickup(consignmentId, o) {
      const r = await api.call("POST", `/api/v2/orders/${encodeURIComponent(consignmentId)}/reverse-pickup`, {
        ...(o.weightGrams ? { item_weight: o.weightGrams } : {}),
        ...(o.note ? { special_instruction: o.note.slice(0, 254) } : {}),
      });
      if (!r.ok) return r;
      const d = obj(r.data.data);
      const id = str(d.consignment_id);
      return id ? { ok: true, data: { consignmentId: id, deliveryFee: toTaka(d.delivery_fee) } } : fail("bad_response", "No consignment id in the response");
    },

    async exchange(consignmentId, o) {
      const r = await api.call("POST", `/api/v2/orders/${encodeURIComponent(consignmentId)}/exchange`, {
        collectable_amount: o.collectableAmount,
        ...(o.weightGrams ? { item_weight: o.weightGrams } : {}),
        ...(o.note ? { special_instruction: o.note.slice(0, 254) } : {}),
      });
      return r.ok ? booking(r.data) : r;
    },

    async resolveLocation(address) {
      if (address.trim().length < 10) return { ok: true, data: null };
      const r = await api.call("POST", "/api/v2/address-details", { query: address.slice(0, 200) });
      if (!r.ok) return r.kind === "rejected" ? { ok: true, data: null } : r; // "can't tell" is not a provider failure
      const d = obj(r.data.data);
      const cityId = int(d.city_id);
      const zoneId = int(d.zone_id);
      return { ok: true, data: cityId && zoneId ? { cityId, zoneId } : null };
    },

    parseWebhook(headers, body): WebhookParse {
      const sent = headers.get("x-cb-webhook-integration-header") ?? "";
      // Carrybee sends the secret we typed into its Webhook form. Only if no secret is set do we accept the integration id.
      const known = c.webhookSecret ? [c.webhookSecret] : c.webhookIntegrationId ? [c.webhookIntegrationId] : [];
      if (!sent || !known.some((k) => safeEqual(sent, k))) return { kind: "unauthorized" };
      const o = obj(body);
      if (o.event === "webhook.integration") return { kind: "handshake" };
      const e = carrybeeEvent(o);
      return e ? { kind: "events", events: [e] } : { kind: "invalid", reason: "No consignment_id or event" };
    },
  };
}
