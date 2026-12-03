// Cart in localStorage. Prices here are for display only: the server
// recalculates everything from the database when the order is placed.

import { MAX_LINE_QTY, MAX_ORDER_LINES } from "@crossbow/core/constants";

export interface CartLine {
  sku: string;
  qty: number;
  // display snapshot
  name: string;
  slug: string;
  size: string;
  color: string;
  unitPrice: number;
  currency: string;
  /** 400w image URL for the cart thumbnail (refreshed from the server when the cart opens). */
  image?: string | null;
}

import { CART_EVENT as EVENT, CART_KEY as KEY, CART_OPEN_EVENT } from "./cart-storage.ts";

export function readCart(): CartLine[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((l) => l && typeof l.sku === "string" && Number.isInteger(l.qty) && l.qty > 0) : [];
  } catch {
    return [];
  }
}

function write(lines: CartLine[]): void {
  localStorage.setItem(KEY, JSON.stringify(lines));
  window.dispatchEvent(new Event(EVENT));
}

export function addToCart(line: CartLine): void {
  const lines = readCart();
  const existing = lines.find((l) => l.sku === line.sku);
  if (existing) existing.qty = Math.min(existing.qty + line.qty, MAX_LINE_QTY);
  else if (lines.length < MAX_ORDER_LINES) lines.push({ ...line, qty: Math.min(line.qty, MAX_LINE_QTY) });
  write(lines);
}

export function setQty(sku: string, qty: number): void {
  write(
    readCart()
      .map((l) => (l.sku === sku ? { ...l, qty: Math.min(Math.max(qty, 0), MAX_LINE_QTY) } : l))
      .filter((l) => l.qty > 0),
  );
}

export function clearCart(): void {
  write([]);
}

/** Replace the whole cart (after the server corrected prices or quantities). */
export function replaceCart(lines: CartLine[]): void {
  write(lines.filter((l) => l.qty > 0).slice(0, MAX_ORDER_LINES));
}

/** Open the side cart (components/cart/SideCart.astro listens). */
export function openCart(): void {
  window.dispatchEvent(new Event(CART_OPEN_EVENT));
}

/** Re-render when the cart changes (this tab or another tab). */
export function onCartChange(fn: () => void): () => void {
  const storage = (e: StorageEvent) => e.key === KEY && fn();
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", storage);
  };
}
