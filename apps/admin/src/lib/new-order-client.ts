// Admin → New order page script (browser). Never import db code or zod here.
// The server prices everything: this only collects the form, asks /api/manual-orders/quote
// for the totals and shows them, then posts the order once (one idempotencyKey per page load).
import { formatMoney } from "@crossbow/core/utils/money";
import { thumbUrl } from "./image-uploader.ts";
import { RISK_CLASS, RISK_LABEL } from "./orders-ui.ts";
import { api, guardUnsaved, toast } from "./ui-client.ts";

interface Variant { sku: string; size: string; color: string; stock: number }
interface Product { id: number; name: string; image: string | null; price: number; currency: string; variants: Variant[] }
interface Line { sku: string; name: string; size: string; color: string; image: string | null; price: number; stock: number; qty: number; unitPrice: number | null }
interface Quote {
  subtotal: number; deliveryCharge: number; discount: number; total: number; codAmount: number; zoneCharge: number; currency: string;
  lines: { sku: string; unitPrice: number; qty: number }[]; manualPrices: string[];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const debounce = (fn: () => void, ms: number) => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return () => { clearTimeout(t); t = setTimeout(fn, ms); };
};

export function initNewOrder(): void {
  const form = document.getElementById("new-order") as HTMLFormElement | null;
  if (!form) return;
  const canPrice = form.dataset.canPrice === "1";
  const canCheck = form.dataset.canCheck === "1";
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const field = <T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(name: string) => form.elements.namedItem(name) as T;
  const value = (name: string) => String(new FormData(form).get(name) ?? "").trim();
  const num = (name: string) => (value(name) === "" ? undefined : Number(value(name)));

  const idempotencyKey = crypto.randomUUID();
  const lines: Line[] = [];
  let dirty = false;
  let saving = false;
  let quote: Quote | null = null;
  guardUnsaved(() => dirty && !saving);

  // ---- errors ----
  const clearErrors = () => form.querySelectorAll<HTMLElement>("[data-error]").forEach((e) => { e.hidden = true; e.textContent = ""; });
  const showErrors = (fields: Record<string, string> = {}) => {
    let first: HTMLElement | null = null;
    for (const [k, msg] of Object.entries(fields)) {
      const key = k.startsWith("items") ? "items" : k;
      const el = form.querySelector<HTMLElement>(`[data-error="${CSS.escape(key)}"]`);
      if (!el) continue;
      el.textContent = msg;
      el.hidden = false;
      first ??= el;
    }
    first?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  // ---- a) customer lookup ----
  const phone = $<HTMLInputElement>("no-phone");
  const customerBox = $<HTMLElement>("no-customer");
  let lookedUp = "";
  const lookup = async () => {
    const digits = phone.value.replace(/\D/g, "").replace(/^880/, "0");
    if (!/^01[3-9]\d{8}$/.test(digits) || digits === lookedUp) return;
    lookedUp = digits;
    const r = await api<{ last: Record<string, string | null> | null; history: Record<string, number | boolean | null | object> | null }>(
      `/api/manual-orders/customer?phone=${encodeURIComponent(digits)}`, undefined, "GET",
    );
    if (!r.ok) return;
    const parts: string[] = [];
    const h = r.history as { total: number; delivered: number; cancelled: number; returned: number; risky: boolean; blocked: { reason: string } | null } | null;
    if (h) {
      parts.push(h.total
        ? `<span>${h.total} order${h.total === 1 ? "" : "s"}: ${h.delivered} delivered, ${h.cancelled} cancelled, ${h.returned} returned</span>`
        : `<span class="text-muted">New customer, no orders yet.</span>`);
      if (h.blocked) parts.push(`<span class="pill border-accent bg-accent text-bg">Blocked: ${esc(h.blocked.reason)}</span>`);
      else if (h.risky) parts.push(`<span class="pill border-accent text-accent">Many returns/cancels</span>`);
      parts.push(`<span data-risk class="pill border-line text-muted">Phone check…</span>`);
      parts.push(`<a class="link" href="/customers?phone=${encodeURIComponent(digits)}" target="_blank" rel="noopener">History</a>`);
    }
    const last = r.last;
    if (last) {
      const fill = (name: string, v: string | null | undefined) => {
        const el = field<HTMLInputElement>(name);
        if (el && v && !el.value.trim()) el.value = v;
      };
      fill("customer.name", last.name);
      fill("customer.email", last.email);
      fill("address.full", last.full);
      fill("address.postalCode", last.postalCode);
      const district = field<HTMLSelectElement>("address.district");
      if (!district.value && last.district) district.value = last.district;
      if (last.district === "Dhaka" && last.zone && !value("address.zone")) {
        form.querySelector<HTMLInputElement>(`input[name="address.zone"][value="${CSS.escape(last.zone)}"]`)?.click();
      }
      parts.push(`<span class="text-muted">Filled in from the last order: check and edit if needed.</span>`);
      syncZone();
      requestQuote();
    }
    customerBox.innerHTML = parts.map((p) => `<div class="flex flex-wrap items-center gap-2">${p}</div>`).join("");
    customerBox.hidden = parts.length === 0;
    if (h && canCheck) {
      const risk = await api<{ level: keyof typeof RISK_LABEL }>("/api/phone-check", { phone: digits });
      const pill = customerBox.querySelector<HTMLElement>("[data-risk]");
      if (pill) {
        if (risk.ok) { pill.className = `pill ${RISK_CLASS[risk.level]}`; pill.textContent = `Phone check: ${RISK_LABEL[risk.level]}`; }
        else pill.remove();
      }
    }
  };
  phone.addEventListener("blur", lookup);
  phone.addEventListener("input", debounce(lookup, 500));

  // ---- b) items ----
  const search = $<HTMLInputElement>("no-search");
  const results = $<HTMLUListElement>("no-results");
  const linesEl = $<HTMLUListElement>("no-lines");
  const linesEmpty = $<HTMLElement>("no-lines-empty");
  let found: Product[] = [];
  const runSearch = async () => {
    const q = search.value.trim();
    if (q.length < 2) { results.hidden = true; return; }
    const r = await api<{ products: Product[] }>(`/api/manual-orders/products?q=${encodeURIComponent(q)}`, undefined, "GET");
    if (!r.ok || search.value.trim() !== q) return;
    found = r.products;
    results.innerHTML = found.length
      ? found.map((p) => `
        <li class="flex gap-3 p-3">
          ${p.image ? `<img src="${esc(thumbUrl(p.image))}" alt="" class="size-12 shrink-0 rounded-sm object-cover" loading="lazy" />` : `<span class="size-12 shrink-0 rounded-sm bg-canvas"></span>`}
          <div class="min-w-0 flex-1">
            <p class="truncate font-medium">${esc(p.name)} <span class="font-normal text-muted">${esc(formatMoney(p.price, p.currency))}</span></p>
            <div class="mt-1.5 flex flex-wrap gap-1.5">
              ${p.variants.map((v) => `<button type="button" class="btn btn-sm" data-pick="${esc(v.sku)}" data-product="${p.id}" ${v.stock < 1 ? "disabled" : ""} title="${esc(v.sku)}">
                ${esc(v.size)}${v.color ? ` · ${esc(v.color)}` : ""} <span class="text-muted">(${v.stock})</span></button>`).join("")}
            </div>
          </div>
        </li>`).join("")
      : `<li class="p-3 text-sm text-muted">No active product matches.</li>`;
    results.hidden = false;
  };
  search.addEventListener("input", debounce(runSearch, 250));
  results.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-pick]");
    if (!btn) return;
    const p = found.find((x) => String(x.id) === btn.dataset.product);
    const v = p?.variants.find((x) => x.sku === btn.dataset.pick);
    if (!p || !v) return;
    const existing = lines.find((l) => l.sku === v.sku);
    if (existing) existing.qty = Math.min(existing.qty + 1, existing.stock, 10);
    else lines.push({ sku: v.sku, name: p.name, size: v.size, color: v.color, image: p.image, price: p.price, stock: v.stock, qty: 1, unitPrice: null });
    dirty = true;
    renderLines();
    requestQuote();
    search.value = "";
    results.hidden = true;
    search.focus();
  });

  const renderLines = () => {
    linesEmpty.hidden = lines.length > 0;
    linesEl.hidden = lines.length === 0;
    const q = new Map((quote?.lines ?? []).map((l) => [l.sku, l]));
    linesEl.innerHTML = lines.map((l, i) => {
      const manual = quote?.manualPrices.includes(l.sku);
      const lineTotal = q.get(l.sku) ? formatMoney(q.get(l.sku)!.unitPrice * l.qty, quote!.currency) : "—";
      return `
      <li class="flex flex-wrap items-center gap-3 py-3" data-line="${i}">
        ${l.image ? `<img src="${esc(thumbUrl(l.image))}" alt="" class="size-12 shrink-0 rounded-sm object-cover" />` : `<span class="size-12 shrink-0 rounded-sm bg-canvas"></span>`}
        <div class="min-w-0 flex-1 basis-40">
          <p class="truncate font-medium">${esc(l.name)}</p>
          <p class="text-[0.8125rem] text-muted">Size ${esc(l.size)}${l.color ? ` · ${esc(l.color)}` : ""} · <span class="font-mono">${esc(l.sku)}</span> · ${l.stock} in stock
            ${manual ? ` <span class="pill pill-amber">manual price</span>` : ""}</p>
        </div>
        <label class="flex items-center gap-1.5 text-sm"><span class="text-muted">Qty</span>
          <input type="number" class="input w-20" min="1" max="${Math.min(l.stock, 10)}" step="1" value="${l.qty}" data-qty /></label>
        ${canPrice
          ? `<label class="flex items-center gap-1.5 text-sm"><span class="text-muted">Price</span>
              <input type="number" class="input w-28" min="0" step="1" placeholder="${l.price}" value="${l.unitPrice ?? ""}" data-price /></label>`
          : `<span class="text-sm text-muted tabular-nums">${esc(formatMoney(l.price, "BDT"))}</span>`}
        <span class="w-24 text-right font-semibold tabular-nums">${esc(lineTotal)}</span>
        <button type="button" class="btn btn-icon btn-ghost" data-remove aria-label="Remove ${esc(l.name)}">✕</button>
      </li>`;
    }).join("");
  };
  linesEl.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    const li = t.closest<HTMLElement>("[data-line]");
    const line = li ? lines[Number(li.dataset.line)] : undefined;
    if (!line) return;
    if (t.matches("[data-qty]")) line.qty = Math.max(1, Math.min(Math.floor(Number(t.value) || 1), line.stock, 10));
    if (t.matches("[data-price]")) line.unitPrice = t.value.trim() === "" ? null : Math.max(0, Math.floor(Number(t.value) || 0));
    dirty = true;
    renderLines();
    requestQuote();
  });
  linesEl.addEventListener("click", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>("[data-remove]")?.closest<HTMLElement>("[data-line]");
    if (!li) return;
    lines.splice(Number(li.dataset.line), 1);
    dirty = true;
    renderLines();
    requestQuote();
  });

  // ---- c) delivery & payment toggles ----
  const syncZone = () => {
    const dhaka = value("address.district") === "Dhaka";
    $("no-zone").hidden = !dhaka;
  };
  const syncPayment = () => {
    const manual = value("payment.method") !== "cod";
    $("no-paid").hidden = !manual;
    $("no-verified").hidden = !(manual && value("payment.status") === "verified");
  };

  // ---- totals (server quote) ----
  const totalsEl = $<HTMLElement>("no-totals");
  const quoteError = $<HTMLElement>("no-quote-error");
  const setT = (k: string, text: string, show = true) => {
    const dd = totalsEl.querySelector<HTMLElement>(`[data-t="${k}"]`)!;
    dd.textContent = text;
    dd.hidden = !show;
    const dt = totalsEl.querySelector<HTMLElement>(`[data-t-row="${k}"]`);
    if (dt) dt.hidden = !show;
  };
  const verified = () => value("payment.method") !== "cod" && value("payment.status") === "verified";
  const body = () => ({
    idempotencyKey,
    source: value("source"),
    customer: { name: value("customer.name"), phone: value("customer.phone"), email: value("customer.email") },
    address: {
      district: value("address.district"),
      zone: value("address.zone"),
      full: value("address.full"),
      postalCode: value("address.postalCode"),
      note: value("address.note"),
    },
    items: lines.map((l) => ({ sku: l.sku, qty: l.qty, ...(canPrice && l.unitPrice !== null ? { unitPrice: l.unitPrice } : {}) })),
    ...(canPrice && num("deliveryCharge") !== undefined ? { deliveryCharge: num("deliveryCharge") } : {}),
    couponCode: value("couponCode"),
    payment: {
      method: value("payment.method"),
      status: verified() ? "verified" : "unpaid",
      ...(verified() ? { amountPaid: num("payment.amountPaid"), trxId: value("payment.trxId"), senderNumber: value("payment.senderNumber") } : {}),
    },
    confirmed: (field<HTMLInputElement>("confirmed")).checked,
  });

  let quoteSeq = 0;
  const runQuote = async () => {
    const b = body();
    const district = b.address.district;
    if (!lines.length || !district || (district === "Dhaka" && !b.address.zone)) {
      quote = null;
      for (const k of ["subtotal", "deliveryCharge", "total", "codAmount"]) setT(k, "—");
      setT("discount", "", false);
      setT("paid", "", false);
      quoteError.hidden = true;
      renderLines();
      return;
    }
    const seq = ++quoteSeq;
    const r = await api<Quote>("/api/manual-orders/quote", {
      items: b.items, address: { district, zone: b.address.zone }, couponCode: b.couponCode,
      ...("deliveryCharge" in b ? { deliveryCharge: b.deliveryCharge } : {}),
      payment: { status: b.payment.status, amountPaid: b.payment.amountPaid },
    });
    if (seq !== quoteSeq) return;
    if (!r.ok) {
      quote = null;
      quoteError.textContent = r.message;
      quoteError.hidden = false;
      renderLines();
      return;
    }
    quote = r;
    quoteError.hidden = true;
    const m = (n: number) => formatMoney(n, r.currency);
    setT("subtotal", m(r.subtotal));
    setT("deliveryCharge", r.deliveryCharge !== r.zoneCharge ? `${m(r.deliveryCharge)} (zone ${m(r.zoneCharge)})` : m(r.deliveryCharge));
    setT("discount", `−${m(r.discount)}`, r.discount > 0);
    setT("total", m(r.total));
    setT("paid", `−${m(r.total - r.codAmount)}`, r.total !== r.codAmount);
    setT("codAmount", m(r.codAmount));
    const delivery = $<HTMLInputElement>("no-delivery");
    if (canPrice) delivery.placeholder = `Zone charge: ${r.zoneCharge}`;
    else delivery.value = m(r.deliveryCharge);
    renderLines();
  };
  const requestQuote = debounce(runQuote, 300);

  form.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
    if (t === search || t.closest("#no-lines")) return;
    dirty = true;
    syncZone();
    syncPayment();
    const name = (t as HTMLInputElement).name ?? "";
    if (/^(address\.(district|zone)|deliveryCharge|couponCode|payment\.)/.test(name)) requestQuote();
  });
  form.addEventListener("change", (e) => {
    const name = (e.target as HTMLInputElement).name ?? "";
    syncZone();
    syncPayment();
    if (/^(address\.(district|zone)|payment\.)/.test(name)) requestQuote();
  });

  // ---- submit ----
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (saving) return;
    clearErrors();
    const b = body();
    const missing: Record<string, string> = {};
    if (!b.source) missing.source = "Choose where the order came from";
    if (!lines.length) missing.items = "Add at least one item";
    if (Object.keys(missing).length) { showErrors(missing); return; }
    saving = true;
    const r = await api<{ orderNo: string; existing: boolean }>("/api/manual-orders", b);
    if (!r.ok) {
      saving = false;
      showErrors(r.fields);
      toast(r.message, "error");
      return;
    }
    dirty = false;
    sessionStorage.setItem("cbf_flash", r.existing ? "This order was already created." : `Order ${r.orderNo} created.`);
    location.href = `/orders/${encodeURIComponent(r.orderNo)}`;
  });

  syncZone();
  syncPayment();
}
