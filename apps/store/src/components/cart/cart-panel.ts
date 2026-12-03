// Draws a CartPanel (CartPanel.astro) from the localStorage cart and keeps it
// in step with the server: validate() asks /api/cart/validate once and writes
// the current prices, names, images and capped quantities back to the cart.
// Money shown here is cosmetic; checkout recalculates everything on the server.

import { MAX_LINE_QTY } from "@crossbow/core/constants";
import { formatMoney } from "@crossbow/core/utils/money";
import { productImageUrl } from "../../lib/images.ts";
import { type CartLine, onCartChange, readCart, replaceCart, setQty } from "../islands/cart.ts";

interface ServerLine {
  sku: string;
  qty: number;
  product: { slug: string; name: string; size: string; color: string; image: string | null } | null;
  price: number | null;
  currency: string | null;
  maxQty: number;
  flags: { unavailable: boolean; priceChanged: boolean; qtyReduced: boolean };
}

const SOLD_OUT = "Sold out — remove to continue";

export interface CartPanel {
  render(): void;
  /** Re-check the cart with the server (once per open). */
  validate(): Promise<void>;
}

export function mountCartPanel(root: HTMLElement): CartPanel {
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const title = $("[data-cart-title]");
  const countText = $("[data-cart-count-text]");
  const status = $("[data-cart-status]");
  const empty = $("[data-cart-empty]");
  const list = $<HTMLUListElement>("[data-cart-lines]");
  const foot = $("[data-cart-foot]");
  const subtotalEl = $("[data-cart-subtotal]");
  const blocked = $("[data-cart-blocked]");
  const checkout = $<HTMLAnchorElement>("[data-cart-checkout]");
  const template = $<HTMLTemplateElement>("template[data-cart-line]");

  // What the last server check said, per SKU. Kept for the page's lifetime.
  const notices = new Map<string, string>();
  const soldOut = new Set<string>();
  const maxQty = new Map<string, number>();
  let checking = 0;

  checkout.addEventListener("click", (e) => {
    if (checkout.getAttribute("aria-disabled") === "true") e.preventDefault();
  });

  function line(l: CartLine): HTMLLIElement {
    const li = (template.content.firstElementChild as HTMLLIElement).cloneNode(true) as HTMLLIElement;
    const q = <T extends Element = HTMLElement>(s: string) => li.querySelector<T>(s)!;
    const out = soldOut.has(l.sku);
    const max = Math.min(maxQty.get(l.sku) ?? MAX_LINE_QTY, MAX_LINE_QTY);
    li.dataset.sku = l.sku;

    for (const a of li.querySelectorAll<HTMLAnchorElement>("[data-link]")) a.href = `/product/${encodeURIComponent(l.slug)}`;
    const img = q<HTMLImageElement>("[data-img]");
    if (l.image) {
      img.addEventListener("error", () => (img.hidden = true), { once: true }); // keep the grey box, not a broken icon
      img.src = l.image;
    } else img.hidden = true;
    if (out) img.classList.add("opacity-40");
    q("[data-name]").textContent = l.name;
    q("[data-variant]").textContent = l.size ? `Size ${l.size}` : "";
    q("[data-price]").textContent = formatMoney(l.unitPrice, l.currency);
    q("[data-act=remove]").setAttribute("aria-label", `Remove ${l.name}${l.size ? `, size ${l.size}` : ""}`);

    const notice = q("[data-notice]");
    const text = notices.get(l.sku);
    if (text) {
      notice.textContent = text;
      notice.hidden = false;
    }

    if (out) {
      q("[data-qty-row]").remove();
    } else {
      q("[data-qty-group]").setAttribute("aria-label", `Quantity of ${l.name}`);
      q<HTMLOutputElement>("[data-qty]").value = String(l.qty);
      const dec = q<HTMLButtonElement>("[data-act=dec]");
      const inc = q<HTMLButtonElement>("[data-act=inc]");
      dec.setAttribute("aria-label", "Decrease quantity");
      inc.setAttribute("aria-label", "Increase quantity");
      dec.disabled = l.qty <= 1;
      inc.disabled = l.qty >= max;
      q("[data-total]").textContent = formatMoney(l.unitPrice * l.qty, l.currency);
    }
    return li;
  }

  function render() {
    const lines = readCart();
    const count = lines.reduce((n, l) => n + l.qty, 0);
    countText.textContent = `(${count})`;
    empty.hidden = lines.length > 0;
    foot.hidden = lines.length === 0;

    // The list is rebuilt: remember which control had focus and put it back.
    const active = document.activeElement as HTMLElement | null;
    const focusSku = active && list.contains(active) ? active.closest<HTMLElement>("[data-line]")?.dataset.sku : undefined;
    const focusAct = active?.dataset.act;
    const oldOrder = [...list.children].map((li) => (li as HTMLElement).dataset.sku);

    list.replaceChildren(...lines.map(line));

    if (focusSku) {
      const li = [...list.children].find((el) => (el as HTMLElement).dataset.sku === focusSku) as HTMLElement | undefined;
      if (li) {
        const btn = li.querySelector<HTMLButtonElement>(`[data-act="${focusAct}"]`);
        // A stepper button that just became disabled hands focus to its neighbour.
        const target = btn && !btn.disabled ? btn : li.querySelector<HTMLElement>("[data-act]:not(:disabled)");
        target?.focus();
      } else {
        // The line was removed: go to the line that took its place, else the heading.
        const i = oldOrder.indexOf(focusSku);
        const next = (list.children[i] ?? list.children[i - 1]) as HTMLElement | undefined;
        (next?.querySelector<HTMLElement>("[data-act=remove]") ?? title).focus();
      }
    }

    const available = lines.filter((l) => !soldOut.has(l.sku));
    const currency = lines[0]?.currency ?? "BDT";
    subtotalEl.textContent = formatMoney(available.reduce((s, l) => s + l.unitPrice * l.qty, 0), currency);

    const isBlocked = lines.some((l) => soldOut.has(l.sku));
    blocked.hidden = !isBlocked;
    if (isBlocked) {
      checkout.removeAttribute("href");
      checkout.setAttribute("aria-disabled", "true");
      checkout.setAttribute("role", "link");
    } else {
      checkout.href = "/checkout";
      checkout.removeAttribute("aria-disabled");
      checkout.removeAttribute("role");
    }
  }

  async function validate() {
    const sent = readCart();
    if (!sent.length) return;
    const run = ++checking;
    let server: ServerLine[];
    try {
      const res = await fetch("/api/cart/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: sent.map((l) => ({ sku: l.sku, qty: l.qty, price: l.unitPrice })) }),
      });
      if (!res.ok) return; // rate limited or offline: keep showing the saved cart
      server = ((await res.json()) as { lines: ServerLine[] }).lines;
    } catch {
      return;
    }
    if (run !== checking) return; // a newer check started

    const bySku = new Map(server.map((s) => [s.sku, s]));
    let changed = false;
    // Apply to the cart as it is now (the customer may have changed it meanwhile).
    const next = readCart().map((l): CartLine => {
      const s = bySku.get(l.sku);
      if (!s) return l;
      if (s.flags.unavailable || !s.product || s.price === null || !s.currency) {
        if (!soldOut.has(l.sku)) changed = true;
        soldOut.add(l.sku);
        notices.set(l.sku, SOLD_OUT);
        return s.product ? { ...l, name: s.product.name } : l;
      }
      if (soldOut.delete(l.sku)) notices.delete(l.sku);
      maxQty.set(l.sku, s.maxQty);
      const qty = Math.min(l.qty, s.maxQty);
      const msgs: string[] = [];
      if (l.unitPrice !== s.price) msgs.push(`Price updated to ${formatMoney(s.price, s.currency)}`);
      if (qty < l.qty) msgs.push(`Only ${s.maxQty} available, quantity updated`);
      if (msgs.length) {
        notices.set(l.sku, msgs.join(". "));
        changed = true;
      }
      return {
        ...l,
        qty,
        unitPrice: s.price,
        currency: s.currency,
        name: s.product.name,
        slug: s.product.slug,
        size: s.product.size,
        color: s.product.color,
        image: s.product.image ? productImageUrl(s.product.image, 400) : null,
      };
    });
    replaceCart(next); // fires cart:updated → render()
    render(); // also draws the sold-out state when nothing in storage changed
    if (changed) status.textContent = "Your bag was updated. Please check the notes on each item.";
  }

  root.addEventListener("click", (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>("[data-act]");
    const sku = btn?.closest<HTMLElement>("[data-line]")?.dataset.sku;
    if (!btn || !sku || btn.disabled) return;
    const current = readCart().find((l) => l.sku === sku);
    if (!current) return;
    if (btn.dataset.act === "remove") {
      notices.delete(sku);
      soldOut.delete(sku);
      setQty(sku, 0);
      status.textContent = `${current.name} removed from your bag.`;
    } else {
      setQty(sku, current.qty + (btn.dataset.act === "inc" ? 1 : -1));
    }
  });

  onCartChange(render);
  // Back/forward cache can show an old copy of the page.
  window.addEventListener("pageshow", (e) => e.persisted && render());

  return { render, validate };
}
