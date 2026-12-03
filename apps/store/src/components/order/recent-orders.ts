// The last few orders placed in this browser, for the "Recent orders" chips on
// /track. Only the order number and the phone's last 3 digits: nothing that
// identifies the customer.
export const RECENT_ORDERS_KEY = "cbf_recent_orders_v1";
const MAX = 5;

export interface RecentOrder {
  orderNo: string;
  phoneLast3: string;
}

export function readRecentOrders(): RecentOrder[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_ORDERS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((o): o is RecentOrder => typeof o?.orderNo === "string" && typeof o?.phoneLast3 === "string")
      .filter((o) => /^[A-Z0-9-]{4,20}$/.test(o.orderNo) && /^\d{3}$/.test(o.phoneLast3))
      .slice(0, MAX);
  } catch {
    return [];
  }
}

/** Newest first, no duplicates, at most 5. */
export function rememberOrder(order: RecentOrder): void {
  const list = [order, ...readRecentOrders().filter((o) => o.orderNo !== order.orderNo)].slice(0, MAX);
  try {
    localStorage.setItem(RECENT_ORDERS_KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked */
  }
}
