// The courier provider interface. Each courier implements what it supports; the UI shows only those actions.
import type { CourierProviderId, OrderStatus } from "../constants.ts";
import type { CourierResult } from "./request.ts";

export interface CourierCapabilities {
  book: boolean;
  cancel: boolean;
  status: boolean;
  webhook: boolean;
  returnPickup: boolean;
  exchange: boolean;
  phoneCheck: boolean;
  /** City / zone / area pickers in the booking preview. */
  locations: boolean;
}

/** Where the courier delivers, in its own ids. label = "Dhaka › Gulshan › Gulshan 1" for display. */
export interface CourierLocation {
  cityId: number;
  zoneId: number;
  areaId: number | null;
  label: string;
}

export interface BookingRequest {
  orderNo: string;
  recipientName: string;
  recipientPhone: string;
  recipientAltPhone: string | null;
  address: string;
  /** = the order's codAmount (total − amountPaid). */
  codAmount: number;
  weightGrams: number;
  itemCount: number;
  /** "2 × Oxford shirt, 1 × Cap" (cut to the courier's limit). */
  description: string;
  note: string | null;
  location: CourierLocation | null;
}

export interface Booking {
  consignmentId: string;
  /** What the customer types into the courier's tracking page. */
  trackingCode: string;
  deliveryFee: number | null;
  codFee: number | null;
}

/** One courier status change, from a webhook or a poll. event = the courier's name, e.g. "order.delivered". */
export interface CourierEvent {
  consignmentId: string;
  /** Our order number, when the courier sends it back (merchant_order_id). */
  orderNo: string | null;
  event: string;
  at: string;
  attempt?: number;
  reason?: string;
  collectedAmount?: number;
}

export type WebhookParse =
  | { kind: "unauthorized" }
  | { kind: "handshake" }
  | { kind: "events"; events: CourierEvent[] }
  | { kind: "invalid"; reason: string };

export interface CourierProvider {
  id: CourierProviderId;
  label: string;
  capabilities: CourierCapabilities;
  /** Order statuses where a return pickup may be booked (Carrybee: after delivery; Steadfast: before). */
  returnPickupWhen: readonly OrderStatus[];
  book(req: BookingRequest): Promise<CourierResult<Booking>>;
  cancel(consignmentId: string, reason: string): Promise<CourierResult<null>>;
  getStatus(consignmentId: string): Promise<CourierResult<CourierEvent | null>>;
  returnPickup(consignmentId: string, opts: { weightGrams?: number; note?: string | null }): Promise<CourierResult<{ consignmentId: string; deliveryFee: number | null }>>;
  exchange(consignmentId: string, opts: { collectableAmount: number; weightGrams?: number; note?: string | null }): Promise<CourierResult<Booking>>;
  /** Courier ids for an address text, or null when it can't tell. */
  resolveLocation(address: string): Promise<CourierResult<{ cityId: number; zoneId: number } | null>>;
  parseWebhook(headers: Headers, body: unknown): WebhookParse;
}

export const NO_CAPABILITIES: CourierCapabilities = {
  book: false, cancel: false, status: false, webhook: false, returnPickup: false, exchange: false, phoneCheck: false, locations: false,
};
