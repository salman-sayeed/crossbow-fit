// Steadfast (portal.packzy.com). Step 1: phone check (fraud_check) + balance for "Test connection".
// Credentials come from the admin Worker's secrets; this file never reads env.
import { type CourierResult, type FetchFn, courierRequest, fail, safeEqual, toTaka } from "./request.ts";
import { type CourierEvent, type CourierProvider, NO_CAPABILITIES } from "./types.ts";

export const STEADFAST_BASE = "https://portal.packzy.com/api/v1";

export interface SteadfastCredentials {
  apiKey: string;
  secretKey: string;
  /** Bearer token Steadfast sends to our webhook (set in its panel). null = no webhook: status is polled. */
  webhookToken?: string | null;
}

export interface CourierPhoneStats {
  total: number;
  delivered: number;
  cancelled: number;
  fraudReports: number;
}

const headers = (c: SteadfastCredentials) => ({ "Api-Key": c.apiKey, "Secret-Key": c.secretKey, Accept: "application/json" });

let shapeLogged = false;

/** GET /fraud_check/score/{phone} (path from the Step 1 spec; Steadfast does not document it publicly). `logShape` prints the response's key names once (dev only, no values). */
export async function steadfastCheckPhone(
  creds: SteadfastCredentials,
  phone: string,
  opts: { fetch?: FetchFn; logShape?: boolean } = {},
): Promise<CourierResult<CourierPhoneStats>> {
  const r = await courierRequest(`${STEADFAST_BASE}/fraud_check/score/${encodeURIComponent(phone)}`, { method: "GET", headers: headers(creds) }, opts);
  if (!r.ok) return r;
  if (opts.logShape && !shapeLogged) {
    shapeLogged = true;
    console.log("steadfast fraud_check shape:", JSON.stringify(describeShape(r.data)));
  }
  const stats = parseFraudCheck(r.data);
  return stats ? { ok: true, data: stats } : fail("bad_response", "Unexpected fraud_check response");
}

/** GET /get_balance: cheapest call that proves the keys work. */
export async function steadfastBalance(creds: SteadfastCredentials, opts: { fetch?: FetchFn } = {}): Promise<CourierResult<{ balance: number | null }>> {
  const r = await courierRequest(`${STEADFAST_BASE}/get_balance`, { method: "GET", headers: headers(creds) }, opts);
  if (!r.ok) return r;
  const o = asObject(r.data);
  if (!o) return fail("bad_response", "Unexpected balance response");
  if (typeof o.status === "number" && o.status >= 400) return fail(o.status === 401 || o.status === 403 ? "unauthorized" : "rejected", `Steadfast said ${o.status}`, o.status);
  const balance = num(o.current_balance) ?? num(o.balance);
  return { ok: true, data: { balance } };
}

// ---- defensive parsing: the fraud_check shape isn't documented, so match by key name ----

const asObject = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
};

/** Flattens up to two levels ({data: {...}} wrappers), last key wins. */
function flatten(raw: unknown, depth = 0, out: Record<string, unknown> = {}): Record<string, unknown> {
  const o = asObject(raw);
  if (!o || depth > 2) return out;
  for (const [k, v] of Object.entries(o)) {
    if (asObject(v)) flatten(v, depth + 1, out);
    else out[k.toLowerCase()] = v;
  }
  return out;
}

export function parseFraudCheck(raw: unknown): CourierPhoneStats | null {
  const f = flatten(raw);
  const pick = (re: RegExp, not?: RegExp) => {
    for (const [k, v] of Object.entries(f)) if (re.test(k) && !(not && not.test(k))) { const n = num(v); if (n !== null) return n; }
    return null;
  };
  let delivered = pick(/deliver|success/, /un|cancel|fail|ratio|rate|percent/);
  const cancelled = pick(/cancel|return|fail/, /ratio|rate|percent/);
  let total = pick(/^total(_?(parcels?|orders?))?$/);
  let fraudReports = 0;
  for (const [k, v] of Object.entries(f)) {
    if (!/fraud|report/.test(k)) continue;
    if (Array.isArray(v)) fraudReports = Math.max(fraudReports, v.length);
    else fraudReports = Math.max(fraudReports, num(v) ?? 0);
  }
  // fraud reports can sit in an array next to the counts
  const top = asObject(raw);
  for (const [k, v] of Object.entries(top ?? {})) if (/fraud|report/i.test(k) && Array.isArray(v)) fraudReports = Math.max(fraudReports, v.length);
  if (delivered === null && cancelled === null && total === null) return null;
  if (total === null) total = (delivered ?? 0) + (cancelled ?? 0);
  if (delivered === null) delivered = Math.max(0, total - (cancelled ?? 0));
  return { total, delivered, cancelled: cancelled ?? Math.max(0, total - delivered), fraudReports };
}

/** Key names and value types only, for the one-time dev log. */
function describeShape(v: unknown, depth = 0): unknown {
  if (Array.isArray(v)) return depth > 2 ? "array" : [v.length ? describeShape(v[0], depth + 1) : "empty"];
  const o = asObject(v);
  if (!o) return typeof v;
  if (depth > 2) return "object";
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, describeShape(x, depth + 1)]));
}

// ---- booking (Step 3). No sandbox: every successful create_order is a real parcel. ----

/** Steadfast delivery_status → our event name. Known ones become the shared "order.*" names (EVENT_ACTIONS). */
export function steadfastStatusToEvent(status: string): string {
  const s = status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const map: Record<string, string> = {
    pending: "order.picked", // Steadfast: picked up, on the way
    delivered: "order.delivered",
    partial_delivered: "order.partial-delivery",
    hold: "order.delivery-on-hold",
    // "cancelled" = delivery cancelled, the parcel comes back: a flag; staff mark Returned when it arrives.
    cancelled: "steadfast.cancelled",
  };
  return map[s] ?? `steadfast.${s}`;
}

/** "2025-03-02 12:45:30" (Dhaka, no zone) or ISO → ISO UTC. */
function sfTime(v: unknown, fallback: Date): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s)) return new Date(`${s.replace(" ", "T")}+06:00`).toISOString();
  return s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : fallback.toISOString();
}

export function steadfastProvider(c: SteadfastCredentials, opts: { fetch?: FetchFn; now?: () => Date; timeoutMs?: number } = {}): CourierProvider {
  const now = () => opts.now?.() ?? new Date();
  const call = async (method: "GET" | "POST", path: string, body?: unknown): Promise<CourierResult<Record<string, unknown>>> => {
    const r = await courierRequest(`${STEADFAST_BASE}${path}`, {
      method,
      headers: { ...headers(c), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }, opts);
    if (!r.ok) return r;
    const o = asObject(r.data) ?? {};
    // Steadfast also reports errors as HTTP 200 with { status: 400, message / errors }.
    if (typeof o.status === "number" && o.status >= 400) {
      const fields = asObject(o.errors) ? ` (${Object.keys(asObject(o.errors)!).slice(0, 6).join(", ")})` : "";
      return fail(o.status === 401 || o.status === 403 ? "unauthorized" : "rejected", `Steadfast: ${typeof o.message === "string" ? o.message.slice(0, 120) : o.status}${fields}`, o.status);
    }
    return { ok: true, data: o };
  };
  return {
    id: "steadfast",
    label: "Steadfast",
    capabilities: { ...NO_CAPABILITIES, book: true, status: true, returnPickup: true, phoneCheck: true, webhook: !!c.webhookToken },
    returnPickupWhen: ["shipped"], // Steadfast: a return request only before delivery

    async book(req) {
      const r = await call("POST", "/create_order", {
        invoice: req.orderNo, // unique per merchant: Steadfast refuses a second one, so a retry can't book twice
        recipient_name: req.recipientName.slice(0, 100),
        recipient_phone: req.recipientPhone,
        ...(req.recipientAltPhone ? { alternative_phone: req.recipientAltPhone } : {}),
        recipient_address: req.address.slice(0, 250),
        cod_amount: req.codAmount,
        ...(req.note ? { note: req.note.slice(0, 250) } : {}),
        item_description: req.description.slice(0, 250),
        total_lot: Math.max(req.itemCount, 1),
        delivery_type: 0, // home delivery
      });
      if (!r.ok) return r;
      const d = asObject(r.data.consignment) ?? {};
      const id = d.consignment_id !== undefined ? String(d.consignment_id) : "";
      const tracking = typeof d.tracking_code === "string" && d.tracking_code ? d.tracking_code : id;
      return id ? { ok: true, data: { consignmentId: id, trackingCode: tracking, deliveryFee: toTaka(d.delivery_fee), codFee: null } } : fail("bad_response", "No consignment id in the response");
    },

    cancel: async () => fail("rejected", "Steadfast has no cancel API: cancel it in the Steadfast panel"),
    exchange: async () => fail("rejected", "Steadfast has no exchange API"),

    async getStatus(consignmentId) {
      const r = await call("GET", `/status_by_cid/${encodeURIComponent(consignmentId)}`);
      if (!r.ok) return r;
      const status = typeof r.data.delivery_status === "string" ? r.data.delivery_status : null;
      return { ok: true, data: status ? { consignmentId, orderNo: null, event: steadfastStatusToEvent(status), at: now().toISOString() } : null };
    },

    async returnPickup(consignmentId, o) {
      const r = await call("POST", "/create_return_request", { consignment_id: Number(consignmentId) || consignmentId, ...(o.note ? { reason: o.note.slice(0, 200) } : {}) });
      if (!r.ok) return r;
      const id = r.data.id !== undefined ? String(r.data.id) : consignmentId;
      return { ok: true, data: { consignmentId: `RR-${id}`, deliveryFee: null } };
    },

    resolveLocation: async () => ({ ok: true, data: null }),

    parseWebhook(h, body) {
      const auth = h.get("authorization") ?? "";
      const token = auth.replace(/^Bearer\s+/i, "");
      if (!c.webhookToken || !token || !safeEqual(token, c.webhookToken)) return { kind: "unauthorized" };
      const o = asObject(body) ?? {};
      const id = o.consignment_id !== undefined ? String(o.consignment_id) : "";
      if (!id) return { kind: "invalid", reason: "No consignment_id" };
      const type = typeof o.notification_type === "string" ? o.notification_type : "";
      const status = typeof o.status === "string" ? o.status : "";
      const msg = typeof o.tracking_message === "string" ? o.tracking_message.slice(0, 160) : undefined;
      const e: CourierEvent = {
        consignmentId: id,
        orderNo: typeof o.invoice === "string" ? o.invoice : null,
        event: type === "delivery_status" && status ? steadfastStatusToEvent(status) : "steadfast.tracking_update",
        at: sfTime(o.updated_at, now()),
        ...(msg ? { reason: msg } : {}),
        ...(toTaka(o.cod_amount) !== null && type === "delivery_status" ? { collectedAmount: toTaka(o.cod_amount)! } : {}),
      };
      return { kind: "events", events: [e] };
    },
  };
}
