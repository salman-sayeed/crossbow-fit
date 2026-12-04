// /track in the browser (vanilla, no framework). Everything here is an
// enhancement: the page works without it (form POST, server-rendered result).
// - "Recent orders on this device" chips (localStorage, last 5)
// - lookup via fetch: the same POST /track, and the result HTML replaces the form
// - copy buttons, order details open from md, cancel-request dialog
// The phone number is only kept in memory (for the cancel request), never stored.

import { readRecentOrders, rememberOrder } from "../order/recent-orders.ts";
import { type TurnstileClient, createTurnstile } from "../turnstile-client.ts";

const root = document.querySelector<HTMLElement>("[data-track-root]");
if (root) init(root);

function init(root: HTMLElement) {
  const siteKey = root.dataset.siteKey ?? "";
  let phone = ""; // the phone of the order on screen, for the cancel request
  let lookupTurnstile: TurnstileClient | undefined;

  const form = root.querySelector<HTMLFormElement>("[data-track-form]");
  if (form) initForm(form);
  else initResult(); // server-rendered result (no-JS submit): no phone, so no cancel button

  // ---------------------------------------------------------------- lookup
  function initForm(form: HTMLFormElement) {
    const orderInput = form.elements.namedItem("orderNo") as HTMLInputElement;
    const phoneInput = form.elements.namedItem("phone") as HTMLInputElement;
    const error = form.querySelector<HTMLElement>("[data-track-error]")!;
    const submit = form.querySelector<HTMLButtonElement>("[data-track-submit]")!;
    const label = form.querySelector<HTMLElement>("[data-track-submit-label]")!;
    lookupTurnstile = createTurnstile(siteKey, form, form.querySelector("[data-turnstile]")!, "track");
    renderRecent(orderInput, phoneInput);

    const showError = (msg: string) => {
      error.textContent = msg;
      error.hidden = false;
      orderInput.setAttribute("aria-invalid", "true");
      phoneInput.setAttribute("aria-invalid", "true");
      error.focus();
    };

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (submit.getAttribute("aria-busy") === "true") return;
      if (!orderInput.value.trim() || !phoneInput.value.trim()) {
        return showError("Enter your order number and the phone number you ordered with.");
      }
      submit.setAttribute("aria-busy", "true");
      label.textContent = "Checking…";
      const done = () => {
        submit.removeAttribute("aria-busy");
        label.textContent = "Track order";
      };

      const token = await lookupTurnstile!.getToken();
      if (!token && lookupTurnstile!.enabled) {
        done();
        return showError("The security check didn't load. Check your connection and try again.");
      }
      const body = new FormData(form);
      body.set("turnstileToken", token);

      let doc: Document;
      try {
        const res = await fetch("/track", { method: "POST", body });
        doc = new DOMParser().parseFromString(await res.text(), "text/html");
      } catch {
        done();
        lookupTurnstile!.reset();
        return showError("We couldn't reach the store. Check your connection and try again.");
      }
      const result = doc.querySelector("[data-track-result]");
      if (!result) {
        done();
        lookupTurnstile!.reset();
        const msg = doc.querySelector("[data-track-error]")?.textContent?.trim();
        return showError(msg || "Something went wrong. Please try again.");
      }
      phone = phoneInput.value;
      root.replaceChildren(document.importNode(result, true));
      initResult();
      root.querySelector<HTMLElement>("#track-result-title")?.focus();
      window.scrollTo({ top: 0 });
    });
  }

  function renderRecent(orderInput: HTMLInputElement, phoneInput: HTMLInputElement) {
    const box = root.querySelector<HTMLElement>("[data-recent]");
    const recent = readRecentOrders();
    if (!box || !recent.length) return;
    const list = box.querySelector("[data-recent-list]")!;
    for (const o of recent) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "flex h-10 items-center gap-1.5 rounded-button border px-3 text-sm tabular-nums hover:border-ink";
      b.textContent = o.orderNo;
      const hint = document.createElement("span");
      hint.className = "text-xs text-muted";
      hint.textContent = `· …${o.phoneLast3}`;
      hint.setAttribute("aria-hidden", "true");
      b.appendChild(hint);
      b.setAttribute("aria-label", `Use order ${o.orderNo}, phone ending in ${o.phoneLast3}`);
      b.addEventListener("click", () => {
        orderInput.value = o.orderNo;
        phoneInput.placeholder = `Phone ending in ${o.phoneLast3}`;
        phoneInput.focus();
      });
      li.appendChild(b);
      list.appendChild(li);
    }
    box.hidden = false;
  }

  // ---------------------------------------------------------------- result
  function initResult() {
    const result = root.querySelector<HTMLElement>("[data-track-result]");
    if (!result) return;
    try {
      rememberOrder(JSON.parse(result.dataset.trackResult!));
    } catch {
      /* ignore */
    }
    // Order details: closed on phones, open from md.
    const details = result.querySelector<HTMLDetailsElement>("[data-track-details]");
    if (details && matchMedia("(min-width: 768px)").matches) details.open = true;
    if (navigator.clipboard) result.querySelectorAll<HTMLElement>("[data-copy]").forEach((b) => (b.hidden = false));
    if (phone) initCancel(result);
  }

  // Copy buttons (order number, tracking ID).
  const copyLabels = new WeakMap<HTMLElement, string>();
  root.addEventListener("click", async (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>("[data-copy]");
    if (!btn) return;
    const status = root.querySelector<HTMLElement>("[data-copy-status]");
    if (!copyLabels.has(btn)) copyLabels.set(btn, btn.getAttribute("aria-label") ?? "Copy");
    try {
      await navigator.clipboard.writeText(btn.dataset.copy!);
      btn.setAttribute("aria-label", "Copied");
      if (status) status.textContent = `${btn.dataset.copyLabel ?? "Text"} copied`;
    } catch {
      if (status) status.textContent = "Couldn't copy. Select the text instead.";
    }
    setTimeout(() => btn.setAttribute("aria-label", copyLabels.get(btn)!), 2500);
  });

  // ---------------------------------------------------------------- cancel request
  function initCancel(result: HTMLElement) {
    const open = result.querySelector<HTMLButtonElement>("[data-cancel-open]");
    const dialog = result.querySelector<HTMLDialogElement>("[data-cancel-dialog]");
    if (!open || !dialog) return;
    const cancelForm = dialog.querySelector<HTMLFormElement>("[data-cancel-form]")!;
    const error = dialog.querySelector<HTMLElement>("[data-cancel-error]")!;
    const submit = dialog.querySelector<HTMLButtonElement>("[data-cancel-submit]")!;
    const pending = result.querySelector<HTMLElement>("[data-cancel-pending]")!;
    const turnstile = createTurnstile(siteKey, cancelForm, dialog.querySelector("[data-cancel-turnstile]")!, "track_cancel");

    open.hidden = false;
    result.querySelector<HTMLElement>("[data-cancel-fallback]")!.hidden = true;
    open.addEventListener("click", () => {
      error.hidden = true;
      dialog.showModal();
    });
    dialog.querySelector("[data-cancel-close]")!.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      if (!open.hidden) open.focus();
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close(); // backdrop tap
    });

    const showError = (msg: string) => {
      error.textContent = msg;
      error.hidden = false;
    };
    const showPending = () => {
      open.hidden = true;
      dialog.close();
      pending.hidden = false;
      pending.focus();
    };

    cancelForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (submit.getAttribute("aria-busy") === "true") return;
      submit.setAttribute("aria-busy", "true");
      error.hidden = true;
      const token = await turnstile.getToken();
      if (!token && turnstile.enabled) {
        submit.removeAttribute("aria-busy");
        return showError("The security check didn't load. Check your connection and try again.");
      }
      const fields = new FormData(cancelForm);
      const body = {
        orderNo: dialog.dataset.orderNo,
        phone,
        reason: String(fields.get("reason") ?? ""),
        note: String(fields.get("note") ?? ""),
        turnstileToken: token,
      };
      let data: { ok: boolean; error?: string; message?: string };
      try {
        const res = await fetch("/api/track/cancel-request", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        data = await res.json();
      } catch {
        data = { ok: false, message: "We couldn't reach the store. Check your connection and try again." };
      }
      submit.removeAttribute("aria-busy");
      turnstile.reset();
      if (data.ok || data.error === "already_requested") return showPending();
      showError(data.message ?? "Something went wrong. Please try again.");
    });
  }
}
