// Shared enums. Keep these in sync with the CHECK constraints in migrations/.

export const ORDER_STATUSES = [
  "placed",
  "confirmed",
  "packed",
  "shipped",
  "delivered",
  "cancelled",
  "unreachable",
  "returned",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Allowed status changes. Anything not listed is rejected by updateOrderStatus.
 * Stock is reduced on the move into `confirmed` (only reachable from placed/unreachable).
 */
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ["confirmed", "unreachable", "cancelled"],
  unreachable: ["confirmed", "cancelled"],
  confirmed: ["packed", "cancelled"],
  packed: ["shipped", "cancelled"],
  shipped: ["delivered", "returned"],
  delivered: ["returned"],
  cancelled: [],
  returned: [],
};

export const PAYMENT_METHODS = ["cod", "bkash", "nagad"] as const; // "card" reserved for later
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Methods where the customer sends money manually and an admin verifies the TrxID. */
export const MANUAL_PAYMENT_METHODS = ["bkash", "nagad"] as const satisfies readonly PaymentMethod[];

export const PAYMENT_STATUSES = ["unpaid", "pending_verification", "verified", "rejected", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const DELIVERY_ZONES = ["inside_dhaka", "outside_dhaka"] as const;
export type DeliveryZone = (typeof DELIVERY_ZONES)[number];

export const ROLES = ["sysadmin", "admin", "mod"] as const;
export type Role = (typeof ROLES)[number];

export const AUDIENCES = ["men", "women", "unisex"] as const;
export type Audience = (typeof AUDIENCES)[number];

export const PRODUCT_STATUSES = ["draft", "active", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const CURRENCIES = ["BDT"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = "BDT";

/** Admin login session length. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Max different lines and max qty per line in one order (abuse guard). */
export const MAX_ORDER_LINES = 20;
export const MAX_LINE_QTY = 10;
