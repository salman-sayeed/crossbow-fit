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

/** Statuses where the order's items have been taken out of stock. */
export const STOCK_HELD_STATUSES = ["confirmed", "packed", "shipped"] as const satisfies readonly OrderStatus[];

/**
 * What a status change does to stock:
 * - "reduce"  on the move into confirmed (from placed/unreachable)
 * - "restore" when an order that holds stock (confirmed/packed/shipped) becomes cancelled or returned
 * - null otherwise (e.g. placed → cancelled never touched stock)
 */
export function stockChangeFor(from: OrderStatus, to: OrderStatus): "reduce" | "restore" | null {
  const held = (STOCK_HELD_STATUSES as readonly OrderStatus[]).includes(from);
  if (to === "confirmed" && !held) return "reduce";
  if ((to === "cancelled" || to === "returned") && held) return "restore";
  return null;
}

/** A customer may ask to cancel from the tracking page only while the order is in one of these. */
export const CANCEL_REQUESTABLE_STATUSES = ["placed", "confirmed"] as const satisfies readonly OrderStatus[];

/** From here on the courier (name + tracking id) is shown to the customer. */
export const COURIER_VISIBLE_STATUSES = ["shipped", "delivered", "returned"] as const satisfies readonly OrderStatus[];

/** Reasons offered in the "Request cancellation" dialog. */
export const CANCEL_REASONS = ["mistake", "wrong_item", "found_cheaper", "too_slow", "other"] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export const CANCEL_REQUEST_STATES = ["pending", "resolved"] as const;
export type CancelRequestState = (typeof CANCEL_REQUEST_STATES)[number];

export const PAYMENT_METHODS = ["cod", "bkash", "nagad"] as const; // "card" reserved for later
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Methods where the customer sends money manually and an admin verifies the TrxID. */
/**
 * Where an order came from (orders.source). "website" = the store's checkout;
 * the rest are typed in by staff on Admin → New order.
 */
export const ORDER_SOURCES = ["website", "facebook", "instagram", "whatsapp", "phone", "walkin", "other"] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];
export const MANUAL_ORDER_SOURCES = ["facebook", "instagram", "whatsapp", "phone", "walkin", "other"] as const satisfies readonly OrderSource[];
export type ManualOrderSource = (typeof MANUAL_ORDER_SOURCES)[number];
export const ORDER_SOURCE_LABEL: Record<OrderSource, string> = {
  website: "Website", facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", phone: "Phone", walkin: "Walk-in / pickup", other: "Other",
};

export const MANUAL_PAYMENT_METHODS = ["bkash", "nagad"] as const satisfies readonly PaymentMethod[];

export const PAYMENT_STATUSES = ["unpaid", "pending_verification", "verified", "rejected", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/**
 * Delivery zones. The server picks the zone from the district (see
 * deliveryZoneFor in data/districts.ts); charges and labels live in settings.deliveryZones.
 */
export const DELIVERY_ZONES = ["inside_dhaka", "dhaka_suburb", "outside_dhaka"] as const;
export type DeliveryZone = (typeof DELIVERY_ZONES)[number];

export const ROLES = ["sysadmin", "admin", "mod"] as const;
export type Role = (typeof ROLES)[number];

export const AUDIENCES = ["men", "women", "unisex"] as const;
export type Audience = (typeof AUDIENCES)[number];

/**
 * Store sections with a landing page of category cards (/men, /women, …).
 * "accessories" is not an audience: its cards (and its listing) are just the
 * categories admins put on it.
 */
export const SECTIONS = ["men", "women", "unisex", "accessories"] as const;
export type Section = (typeof SECTIONS)[number];
/** /men/all is the full listing of a section, so no category may use this slug. */
export const SECTION_ALL_SLUG = "all";
/** Most category cards on one landing page. */
export const MAX_SECTION_CARDS = 24;

/** Home page hero: most active slides (also a trigger in migration 0012). */
export const MAX_ACTIVE_HERO_SLIDES = 5;
/** Seconds between hero slides. */
export const HERO_INTERVAL = { min: 3, max: 10, default: 5 } as const;

export const PRODUCT_STATUSES = ["draft", "active", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** Listing sort options (?sort= on category pages). First one is the default. */
export const PRODUCT_SORTS = ["newest", "popular", "price_asc", "price_desc", "name_asc", "name_desc"] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export const STOCK_FILTERS = ["all", "in", "out"] as const;
export type StockFilter = (typeof STOCK_FILTERS)[number];

/** Products per listing page. */
export const LISTING_PAGE_SIZE = 24;

/** A product counts as "New" for this many days after it was created (computed, not stored). */
export const NEW_PRODUCT_DAYS = 30;

export function isNewProduct(createdAt: string, now: Date = new Date()): boolean {
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && now.getTime() - created < NEW_PRODUCT_DAYS * 24 * 60 * 60 * 1000;
}

export const CURRENCIES = ["BDT"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = "BDT";

/** Admin login session length. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Daily cleanup job: how long rows are kept. */
export const PHONE_CHECK_TTL_MS = 72 * 60 * 60 * 1000;
export const ACTIVITY_LOG_RETENTION_DAYS = 365;
/** Most rows one cleanup run deletes per table, to stay far below D1's 100k writes/day. The rest go the next day. */
export const CLEANUP_MAX_ROWS_PER_TABLE = 5_000;
/** Contact messages: deleted this long after being marked done… */
export const CONTACT_MESSAGE_DONE_TTL_DAYS = 30;
/** …and any message (done or not) this long after it came in. */
export const CONTACT_MESSAGE_TTL_DAYS = 90;
/** Anti-spam: most contact messages one phone can send in 24 hours. */
export const CONTACT_MESSAGES_PER_PHONE_PER_DAY = 3;

/**
 * Contact form topics (store form + chips, admin inbox). `prefill` starts the
 * WhatsApp message a topic chip opens.
 */
export const CONTACT_TOPICS = [
  { id: "order", label: "Order status", prefill: "Hi, I'd like an update on my order: " },
  { id: "size", label: "Size help", prefill: "Hi, I need help choosing a size for: " },
  { id: "exchange", label: "Exchange", prefill: "Hi, I'd like to ask about an exchange for order: " },
  { id: "bulk", label: "Bulk / custom order", prefill: "Hi, I'm interested in a bulk/custom order: " },
  { id: "other", label: "Something else", prefill: "Hi, " },
] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number]["id"];
export const CONTACT_TOPIC_IDS = CONTACT_TOPICS.map((t) => t.id) as [ContactTopic, ...ContactTopic[]];
export const contactTopicLabel = (id: string) => CONTACT_TOPICS.find((t) => t.id === id)?.label ?? id;
export const CONTACT_MESSAGE_STATUSES = ["new", "done"] as const;
export type ContactMessageStatus = (typeof CONTACT_MESSAGE_STATUSES)[number];

/** Max different lines and max qty per line in one order (abuse guard). */
export const MAX_ORDER_LINES = 20;
export const MAX_LINE_QTY = 10;

export const COUPON_TYPES = ["percent", "fixed"] as const;
export type CouponType = (typeof COUPON_TYPES)[number];

// ---- Courier integrations (couriers/, db/integrations.ts) ----
export const COURIER_PROVIDERS = ["steadfast", "carrybee", "pathao"] as const;
export type CourierProviderId = (typeof COURIER_PROVIDERS)[number];
/** Every courier API call is cut off after this. */
export const COURIER_TIMEOUT_MS = 4000;
/** Consecutive failures that open a provider's circuit breaker, and for how long. */
export const BREAKER_FAILURES = 3;
export const BREAKER_OPEN_MS = 15 * 60 * 1000;
/** Phone check cron (every 5 min): at most this many orders per run. */
export const PHONE_CHECK_BATCH = 20;
/** Phone check result (couriers/risk.ts). A suggestion only: never blocks an order. */
export const RISK_LEVELS = ["green", "yellow", "red", "new", "unavailable"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

// ---- Expenses (finance.view) ----
export const EXPENSE_CATEGORIES = ["ads", "packaging", "photoshoot", "production", "salary", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  ads: "Ads", packaging: "Packaging", photoshoot: "Photoshoot", production: "Production", salary: "Salary", other: "Other",
};

// ---- Stock movements (db/stock.ts) ----
export const STOCK_REASONS = ["order_confirmed", "order_cancelled", "returned", "manual_edit", "restock", "manual_order", "correction"] as const;
export type StockReason = (typeof STOCK_REASONS)[number];
export const STOCK_REASON_LABEL: Record<StockReason, string> = {
  order_confirmed: "Order confirmed", order_cancelled: "Order cancelled", returned: "Returned", manual_edit: "Manual edit",
  restock: "Restock", manual_order: "Manual order", correction: "Correction",
};
/** Default "low stock" level (settings.lowStockThreshold): a size with this many or fewer left. */
export const LOW_STOCK_DEFAULT = 3;
