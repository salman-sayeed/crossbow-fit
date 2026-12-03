// Checkout page script (pages/checkout.astro). Vanilla, no zod or db code.
// - Draws the order summary from the localStorage bag, checked once with /api/cart/validate.
// - Delivery charge from the district (same rule as the server: deliveryZoneFor).
// - Coupon via /api/coupon. Every amount shown is cosmetic: /api/orders recalculates all of it.
// - Saves the form in localStorage (cleared after the order is placed).
// - One idempotencyKey per page load, so a double tap or a retry can't make two orders.
// - Cloudflare Turnstile loads on the first interaction with the form.

import { deliveryZoneFor, isDistrict } from "@crossbow/core/data/districts";
import { formatMoney } from "@crossbow/core/utils/money";
import { normalizeBdPhone } from "@crossbow/core/utils/phone";
import { productImageUrl } from "../../lib/images.ts";
import { type CartLine, readCart, replaceCart } from "../islands/cart.ts";

interface Config {
  currency: string;
  zones: { id: string; label: string; charge: number }[];
  siteKey: string;
}
interface ServerLine {
  sku: string;
  qty: number;
  product: { slug: string; name: string; size: string; color: string; image: string | null } | null;
  price: number | null;
  currency: string | null;
  maxQty: number;
  flags: { unavailable: boolean; priceChanged: boolean; qtyReduced: boolean };
}
interface ApiError {
  ok: false;
  error?: string;
  message?: string;
  fields?: Record<string, string>;
}
type Turnstile = {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id: string): void;
};

const FORM_KEY = "cbf_checkout_v1";
const SAVED_FIELDS = ["name", "phone", "email", "district", "zone", "full", "postalCode", "note", "method"] as const;

const form = document.querySelector<HTMLFormElement>("form[data-checkout]");
if (form) init(form);

function init(form: HTMLFormElement) {
  const cfg = JSON.parse(form.dataset.checkout!) as Config;
  const money = (n: number) => formatMoney(n, cfg.currency);
  const $ = <T extends Element = HTMLElement>(s: string) => form.querySelector<T>(s)!;
  const $$ = <T extends Element = HTMLElement>(s: string) => [...form.querySelectorAll<T>(s)];
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };

  // An empty bag has nothing to check out: home, with the side cart open.
  if (!readCart().length) {
    location.replace("/#bag");
    return;
  }

  let idempotencyKey = crypto.randomUUID();
  let lines: CartLine[] = readCart();
  let soldOut = new Set<string>(); // SKUs that can't be ordered (they stay in the bag until removed)
  const sumLines = () => lines.reduce((s, l) => s + (soldOut.has(l.sku) ? 0 : l.unitPrice * l.qty), 0);
  let subtotal = sumLines();
  let coupon: { code: string; discount: number } | null = null;
  let busy = false;

  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | RadioNodeList | null;
  const value = (name: string) => ((field(name) as HTMLInputElement | null)?.value ?? "").trim();

  // ---------------------------------------------------------------- delivery
  const dhakaBox = $<HTMLFieldSetElement>("[data-dhaka]");
  const deliveryLine = $("[data-delivery-line]");

  function zone() {
    const d = value("district");
    return isDistrict(d) ? deliveryZoneFor(d, value("zone")) : null;
  }
  function deliveryCharge(): number | null {
    const z = zone();
    return z ? (cfg.zones.find((x) => x.id === z)?.charge ?? null) : null;
  }
  function renderDelivery() {
    const isDhaka = value("district") === "Dhaka";
    dhakaBox.hidden = !isDhaka;
    const charge = deliveryCharge();
    deliveryLine.hidden = charge === null;
    deliveryLine.textContent = charge === null ? "" : `Delivery charge: ${money(charge)}`;
  }

  // ---------------------------------------------------------------- summary
  const itemsList = $<HTMLUListElement>("[data-items]");
  const itemsLoading = $("[data-items-loading]");
  const bagNotice = $("[data-bag-notice]");
  const submitText = $("[data-submit-text]");
  const totalText = $("[data-total-text]");

  function renderItems() {
    itemsLoading.hidden = true;
    itemsList.replaceChildren(
      ...lines.map((l) => {
        const li = el("li", "flex gap-3 py-3");
        const thumb = el("div", "relative aspect-[4/5] w-12 shrink-0 bg-line");
        if (l.image) {
          const img = el("img", "aspect-[4/5] w-12 object-cover");
          img.alt = "";
          img.width = 48;
          img.height = 60;
          img.decoding = "async";
          img.addEventListener("error", () => (img.hidden = true), { once: true });
          img.src = l.image;
          thumb.appendChild(img);
        }
        const out = soldOut.has(l.sku);
        const info = el("div", "min-w-0 flex-1 text-sm");
        info.appendChild(el("p", "line-clamp-2 leading-5", l.name));
        info.appendChild(el("p", "text-xs leading-5 text-muted", [l.size && `Size ${l.size}`, out ? "Sold out" : `Qty ${l.qty}`].filter(Boolean).join(" · ")));
        li.appendChild(thumb);
        li.appendChild(info);
        li.appendChild(el("p", "text-sm tabular-nums", out ? "—" : money(l.unitPrice * l.qty)));
        return li;
      }),
    );
  }

  function row(label: string, amount: string, cls = "") {
    const wrap = el("div", `flex items-baseline justify-between gap-4 ${cls}`);
    wrap.appendChild(el("dt", "", label));
    wrap.appendChild(el("dd", "tabular-nums", amount));
    return wrap;
  }

  function renderTotals() {
    const charge = deliveryCharge();
    const discount = coupon ? Math.min(coupon.discount, subtotal) : 0;
    const total = subtotal - discount + (charge ?? 0);
    for (const dl of $$("[data-totals]")) {
      const rows = [row("Subtotal", money(subtotal))];
      if (discount) rows.push(row(`Discount (${coupon!.code})`, `−${money(discount)}`, "text-accent"));
      const pending = value("district") === "Dhaka" ? "Choose area" : "Select district";
      rows.push(row("Delivery", charge === null ? pending : money(charge), charge === null ? "text-muted" : ""));
      rows.push(row("Total", money(total), "border-t pt-3 text-base font-semibold"));
      dl.replaceChildren(...rows);
    }
    totalText.textContent = money(total);
    submitText.textContent = `Place order · ${money(total)}`;
  }

  // Mobile: the summary bar opens and closes the summary.
  const summary = $("[data-summary]");
  const toggle = $<HTMLButtonElement>("[data-summary-toggle]");
  function setSummaryOpen(open: boolean) {
    toggle.setAttribute("aria-expanded", String(open));
    summary.toggleAttribute("data-open", open);
    $("[data-summary-toggle-text]").textContent = open ? "Hide order summary" : "Show order summary";
  }
  toggle.addEventListener("click", () => setSummaryOpen(toggle.getAttribute("aria-expanded") !== "true"));

  // ---------------------------------------------------------------- bag check
  async function checkBag() {
    const sent = readCart();
    if (!sent.length) return location.replace("/#bag");
    let server: ServerLine[];
    try {
      const res = await fetch("/api/cart/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: sent.map((l) => ({ sku: l.sku, qty: l.qty, price: l.unitPrice })) }),
      });
      if (!res.ok) throw new Error(String(res.status));
      server = ((await res.json()) as { lines: ServerLine[] }).lines;
    } catch {
      // Show the saved bag; placing the order checks everything anyway.
      lines = sent;
      renderItems();
      renderTotals();
      return;
    }
    const bySku = new Map(server.map((s) => [s.sku, s]));
    let changed = false;
    soldOut = new Set();
    const soldOutNames: string[] = [];
    const next: CartLine[] = sent.map((l) => {
      const s = bySku.get(l.sku);
      if (!s) return l;
      if (s.flags.unavailable || !s.product || s.price === null || !s.currency) {
        soldOut.add(l.sku);
        soldOutNames.push(s.product?.name ?? l.name);
        return l;
      }
      if (s.qty !== l.qty || s.price !== l.unitPrice) changed = true;
      return {
        ...l,
        qty: s.qty,
        unitPrice: s.price,
        currency: s.currency,
        name: s.product.name,
        slug: s.product.slug,
        size: s.product.size,
        color: s.product.color,
        image: s.product.image ? productImageUrl(s.product.image, 400) : null,
      };
    });
    replaceCart(next);
    lines = next;
    subtotal = sumLines();

    const notes: string[] = [];
    const many = soldOutNames.length > 1;
    if (many || soldOutNames.length) notes.push(`${soldOutNames.join(", ")} ${many ? "are" : "is"} sold out. Remove ${many ? "them" : "it"} from your bag to continue.`);
    if (changed) notes.push("Prices or quantities in your bag were updated to match what's in stock.");
    bagNotice.hidden = !notes.length;
    if (notes.length) setSummaryOpen(true); // on phones the summary starts closed: show what changed
    bagNotice.replaceChildren(notes.join(" "));
    if (soldOut.size) {
      const a = el("a", "ml-1 underline underline-offset-2", "Edit bag");
      a.setAttribute("href", "/cart");
      bagNotice.appendChild(a);
    }
    renderItems();
    if (coupon) await applyCoupon(coupon.code, true);
    renderTotals();
  }

  const orderItems = () => lines.filter((l) => !soldOut.has(l.sku)).map((l) => ({ sku: l.sku, qty: l.qty }));

  // ---------------------------------------------------------------- coupon
  const couponBlock = ($<HTMLTemplateElement>("template[data-coupon-template]").content.firstElementChild!.cloneNode(true)) as HTMLElement;
  const cq = <T extends Element = HTMLElement>(s: string) => couponBlock.querySelector<T>(s)!;
  const couponToggle = cq<HTMLButtonElement>("[data-coupon-toggle]");
  const couponForm = cq("[data-coupon-form]");
  const couponInput = cq<HTMLInputElement>("[data-coupon-input]");
  const couponApply = cq<HTMLButtonElement>("[data-coupon-apply]");
  const couponError = cq("[data-error-for=couponCode]");
  const couponApplied = cq("[data-coupon-applied]");

  // One coupon block, placed in the summary (desktop) or above the button (mobile).
  const wide = matchMedia("(min-width: 1024px)");
  const placeCoupon = () => $(`[data-coupon-slot=${wide.matches ? "desktop" : "mobile"}]`).appendChild(couponBlock);
  placeCoupon();
  wide.addEventListener("change", placeCoupon);

  function setCouponError(msg: string) {
    couponError.textContent = msg;
    couponError.hidden = !msg;
    couponInput.toggleAttribute("aria-invalid", !!msg);
  }
  function openCouponForm(open: boolean) {
    couponToggle.setAttribute("aria-expanded", String(open));
    couponForm.hidden = !open;
  }
  function renderCoupon() {
    couponApplied.hidden = !coupon;
    couponToggle.hidden = !!coupon;
    if (coupon) {
      couponForm.hidden = true;
      cq("[data-coupon-applied-text]").textContent = `${coupon.code} applied — you save ${money(Math.min(coupon.discount, subtotal))}`;
    }
  }

  async function applyCoupon(code: string, quiet = false) {
    code = code.trim().toUpperCase();
    if (!code) return setCouponError("Enter a coupon code.");
    couponApply.disabled = true;
    try {
      const res = await fetch("/api/coupon", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, items: orderItems() }),
      });
      const data = (await res.json()) as { ok: boolean; code?: string; discount?: number; message?: string };
      if (data.ok && data.code) {
        coupon = { code: data.code, discount: data.discount ?? 0 };
        setCouponError("");
        couponInput.value = "";
      } else {
        coupon = null;
        couponInput.value = code;
        openCouponForm(true);
        setCouponError(data.message ?? "This coupon code isn't valid.");
        if (!quiet) couponInput.focus();
      }
    } catch {
      if (!quiet) setCouponError("Couldn't check the coupon. Check your connection and try again.");
    } finally {
      couponApply.disabled = false;
    }
    renderCoupon();
    renderTotals();
    save();
    if (coupon && !quiet) cq<HTMLButtonElement>("[data-coupon-remove]").focus();
  }

  couponToggle.addEventListener("click", () => {
    openCouponForm(couponToggle.getAttribute("aria-expanded") !== "true");
    if (!couponForm.hidden) couponInput.focus();
  });
  couponApply.addEventListener("click", () => applyCoupon(couponInput.value));
  couponInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault(); // apply the coupon, don't place the order
      applyCoupon(couponInput.value);
    }
  });
  couponInput.addEventListener("input", () => setCouponError(""));
  cq("[data-coupon-remove]").addEventListener("click", () => {
    coupon = null;
    renderCoupon();
    renderTotals();
    save();
    openCouponForm(false);
    couponToggle.focus();
  });

  // ---------------------------------------------------------------- saved form
  function save() {
    const data: Record<string, string> = {};
    for (const name of SAVED_FIELDS) data[name] = value(name);
    if (coupon) data.coupon = coupon.code;
    try {
      localStorage.setItem(FORM_KEY, JSON.stringify(data));
    } catch {
      /* storage full or blocked: not important */
    }
  }
  function restore(): string | undefined {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(localStorage.getItem(FORM_KEY) ?? "{}");
    } catch {
      return;
    }
    for (const name of SAVED_FIELDS) {
      const v = data[name];
      const f = field(name);
      if (typeof v !== "string" || !v || !f) continue;
      if (f instanceof RadioNodeList) {
        for (const r of f) if ((r as HTMLInputElement).value === v) (r as HTMLInputElement).checked = true;
      } else if (f instanceof HTMLSelectElement) {
        if ([...f.options].some((o) => o.value === v)) f.value = v;
      } else f.value = v;
    }
    return typeof data.coupon === "string" ? data.coupon : undefined;
  }

  let saveTimer = 0;
  form.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-coupon]")) return;
    clearFieldError(t);
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(save, 300);
  });
  form.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.closest("[data-coupon]")) return;
    if (t.name === "district" || t.name === "zone") {
      renderDelivery();
      renderTotals();
    }
    clearFieldError(t);
    save();
  });

  // ---------------------------------------------------------------- errors
  const formError = $("[data-form-error]");

  function fieldFor(key: string): HTMLElement | null {
    return form.querySelector<HTMLElement>(`[data-field="${key}"]`);
  }
  function showFieldError(key: string, msg: string) {
    if (key === "couponCode") {
      openCouponForm(true);
      return setCouponError(msg);
    }
    const p = form.querySelector<HTMLElement>(`[data-error-for="${key}"]`);
    if (!p) return false;
    p.textContent = msg;
    p.hidden = false;
    fieldFor(key)?.setAttribute("aria-invalid", "true");
    return true;
  }
  function clearFieldError(input: HTMLElement) {
    const name = (input as HTMLInputElement).name;
    // Radio groups: the error belongs to the group, not the radio.
    const k = name === "zone" ? "address.zone" : name === "method" ? "payment.method" : input.dataset.field;
    if (!k) return;
    const p = form.querySelector<HTMLElement>(`[data-error-for="${k}"]`);
    if (p) p.hidden = true;
    fieldFor(k)?.removeAttribute("aria-invalid");
  }
  function clearErrors() {
    $$("[data-error-for]").forEach((p) => {
      if (p.dataset.errorFor !== "couponCode") p.hidden = true;
    });
    $$("[aria-invalid]").forEach((f) => f !== couponInput && f.removeAttribute("aria-invalid"));
    formError.hidden = true;
  }
  function showFormError(msg: string, focus = true) {
    formError.textContent = msg;
    formError.hidden = false;
    if (focus) {
      formError.tabIndex = -1;
      formError.focus();
    }
  }
  /** Show the errors next to their fields and move focus to the first one. */
  function showErrors(errors: Record<string, string>, summaryMsg: string) {
    const shown = Object.entries(errors).filter(([k, m]) => showFieldError(k, m) !== false);
    showFormError(shown.length ? summaryMsg : (Object.values(errors)[0] ?? summaryMsg), false);
    const first = $$("[data-field]").find((f) => f.getAttribute("aria-invalid") === "true");
    (first ?? formError).focus();
    if (!first) formError.tabIndex = -1;
  }

  function validate(): Record<string, string> {
    const e: Record<string, string> = {};
    if (value("name").length < 2) e["customer.name"] = "Enter your full name";
    if (!normalizeBdPhone(value("phone"))) e["customer.phone"] = "Enter a valid Bangladesh mobile number, like 01712345678";
    const email = value("email");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) e["customer.email"] = "Enter a valid email or leave it empty";
    if (!isDistrict(value("district"))) e["address.district"] = "Choose your district";
    else if (!zone()) e["address.zone"] = "Choose Dhaka city or outside the city";
    if (value("full").length < 10) e["address.full"] = "Add house, road and area (at least 10 characters)";
    const postal = value("postalCode");
    if (postal && !/^\d{4}$/.test(postal)) e["address.postalCode"] = "Postal codes have 4 digits";
    if (!value("method")) e["payment.method"] = "Choose a payment method";
    return e;
  }

  // ---------------------------------------------------------------- Turnstile
  const turnstileBox = $("[data-turnstile]");
  let widgetId: string | undefined;
  let token = "";
  let waiting: ((t: string) => void)[] = [];
  let turnstileRequested = false;
  const ts = () => (window as unknown as { turnstile?: Turnstile }).turnstile;

  function loadTurnstile() {
    if (turnstileRequested || !cfg.siteKey) return;
    turnstileRequested = true;
    (window as unknown as Record<string, unknown>).onCbfTurnstile = () => {
      widgetId = ts()!.render(turnstileBox, {
        sitekey: cfg.siteKey,
        size: "flexible",
        appearance: "interaction-only", // only shows when Cloudflare needs the customer to click
        action: "checkout",
        callback: (t: string) => {
          token = t;
          waiting.forEach((fn) => fn(t));
          waiting = [];
        },
        "expired-callback": () => (token = ""),
        "error-callback": () => {
          token = "";
        },
      });
    };
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onCbfTurnstile";
    s.async = true;
    document.head.appendChild(s);
  }
  function getToken(ms = 20_000): Promise<string> {
    // No site key: the check is switched off (or not set up). Don't wait for a widget.
    if (!cfg.siteKey) return Promise.resolve("");
    if (token) return Promise.resolve(token);
    loadTurnstile();
    return new Promise((resolve) => {
      waiting.push(resolve);
      setTimeout(() => resolve(""), ms);
    });
  }
  function resetTurnstile() {
    token = "";
    if (widgetId !== undefined) ts()?.reset(widgetId);
  }
  for (const ev of ["focusin", "pointerdown"]) form.addEventListener(ev, loadTurnstile, { once: true });

  // ---------------------------------------------------------------- submit
  const submit = $<HTMLButtonElement>("[data-submit]");
  const spinner = $("[data-spinner]");
  function setBusy(on: boolean) {
    busy = on;
    submit.setAttribute("aria-busy", String(on));
    spinner.hidden = !on;
    if (on) submitText.textContent = "Placing order…";
    else renderTotals();
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    clearErrors();

    if (soldOut.size) return showFormError("Some items in your bag are sold out. Remove them from your bag to continue.");
    if (!orderItems().length) return location.replace("/#bag");
    const errors = validate();
    if (Object.keys(errors).length) return showErrors(errors, "Please check the highlighted fields.");

    setBusy(true);
    const turnstileToken = await getToken();
    if (!turnstileToken && cfg.siteKey) {
      setBusy(false);
      return showFormError("The security check didn't load. Check your connection and try again.");
    }

    const isDhaka = value("district") === "Dhaka";
    const body = {
      idempotencyKey,
      customer: { name: value("name"), phone: value("phone"), email: value("email") },
      address: {
        district: value("district"),
        zone: isDhaka ? value("zone") : undefined,
        full: value("full"),
        postalCode: value("postalCode"),
        note: value("note"),
      },
      items: orderItems(),
      payment: { method: value("method") },
      couponCode: coupon?.code,
      turnstileToken,
      website: (field("website") as HTMLInputElement | null)?.value ?? "",
    };

    let res: Response;
    let data: { ok: true; orderNo: string } | ApiError;
    try {
      res = await fetch("/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      data = await res.json();
    } catch {
      setBusy(false);
      resetTurnstile();
      // Same idempotencyKey on retry: if the order did go through, the retry returns it.
      return showFormError("We couldn't reach the store. Check your connection and try again. You won't get a duplicate order.");
    }

    if (data.ok) {
      try {
        localStorage.removeItem(FORM_KEY);
      } catch {
        /* ignore */
      }
      location.href = `/order/placed?no=${encodeURIComponent(data.orderNo)}`;
      return; // stay busy while the next page loads
    }

    setBusy(false);
    resetTurnstile();
    const msg = data.message ?? "Something went wrong. Please try again.";
    if (data.error === "coupon_invalid") {
      coupon = null;
      renderCoupon();
      renderTotals();
    }
    if (data.fields && Object.keys(data.fields).length) return showErrors(data.fields, msg);
    showFormError(msg);
    if (data.error === "insufficient_stock" || data.error === "unavailable") checkBag();
  });

  // Back/forward cache: a page shown again is a new checkout attempt.
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    idempotencyKey = crypto.randomUUID();
    setBusy(false);
    if (!readCart().length) location.replace("/#bag");
  });

  // ---------------------------------------------------------------- start
  const savedCoupon = restore();
  if (savedCoupon) coupon = { code: savedCoupon, discount: 0 }; // re-checked by checkBag()
  renderDelivery();
  renderItems();
  renderTotals();
  checkBag();
}
