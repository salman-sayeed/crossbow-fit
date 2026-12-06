// Browser helpers shared by admin pages: JSON API calls, toasts, confirm dialog, unsaved-changes guard.
// Runs in the browser: never import db code or zod here.

export type ApiResult<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string; message: string; fields?: Record<string, string> };

export async function api<T = Record<string, unknown>>(url: string, body?: unknown, method = "POST"): Promise<ApiResult<T>> {
  // A write started by a button click shows on that button: "Saving…", then "Saved ✓" or a shake.
  const btn = method === "GET" ? null : saveButton();
  if (btn) saveStart(btn);
  const r = await request<T>(url, body, method);
  if (btn) saveEnd(btn, r.ok);
  return r;
}

async function request<T>(url: string, body: unknown, method: string): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as ApiResult<T> | null;
    return data ?? { ok: false, error: "bad_response", message: `Request failed (${res.status}).` };
  } catch {
    return { ok: false, error: "network", message: "Network error. Check your connection and try again." };
  }
}

// ---- Toasts: top-centre under the top bar, newest on top, at most 3 ----
export type ToastKind = "ok" | "error" | "warn" | "info";
const TOAST_MS = 5000;
const MAX_TOASTS = 3;
const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const WARN = '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>';
const TOAST_ICON: Record<ToastKind, string> = {
  ok: svg('<path d="M20 6 9 17l-5-5"/>'),
  info: svg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
  warn: svg(WARN),
  error: svg(WARN),
};

function closeToast(el: HTMLElement): void {
  if (el.dataset.closing) return;
  el.dataset.closing = "1";
  el.classList.add("toast-out");
  const done = () => el.remove();
  el.addEventListener("animationend", done, { once: true });
  setTimeout(done, 250); // reduced motion / no animation
}

/** Keep the toast box above open <dialog>s (both live in the top layer; the last one shown wins). */
function raise(box: HTMLElement): void {
  if (!("showPopover" in box)) return;
  try { if (box.matches(":popover-open")) box.hidePopover(); box.showPopover(); } catch { /* not a popover */ }
}

export function toast(message: string, kind: ToastKind = "ok"): void {
  const box = document.getElementById("toasts");
  if (!box) return;
  const error = kind === "error";
  const el = document.createElement("div");
  el.setAttribute("role", error ? "alert" : "status");
  el.className = `toast toast-${kind}`;
  el.innerHTML = `<span class="toast-icon">${TOAST_ICON[kind]}</span><p class="toast-msg"></p>
    <button type="button" class="toast-x" aria-label="Close">${svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>')}</button>`;
  el.querySelector(".toast-msg")!.textContent = message;
  el.querySelector(".toast-x")!.addEventListener("click", () => closeToast(el));
  box.insertBefore(el, box.firstChild);
  // Oldest beyond 3 slide out (they stay in the DOM ~200 ms while closing, so count only open ones).
  [...box.querySelectorAll<HTMLElement>(":scope > .toast:not([data-closing])")].slice(MAX_TOASTS).forEach(closeToast);
  raise(box);
  if (error) return; // errors stay until closed

  // Auto-close after 5 s with a progress bar; hovering (or focusing) pauses it.
  const bar = document.createElement("span");
  bar.className = "toast-bar";
  bar.style.animationDuration = `${TOAST_MS}ms`;
  el.appendChild(bar);
  let left = TOAST_MS;
  let started = Date.now();
  let timer = setTimeout(() => closeToast(el), left);
  const pause = () => { clearTimeout(timer); left -= Date.now() - started; el.classList.add("is-paused"); };
  const resume = () => { started = Date.now(); el.classList.remove("is-paused"); timer = setTimeout(() => closeToast(el), Math.max(left, 800)); };
  el.addEventListener("mouseenter", pause);
  el.addEventListener("mouseleave", resume);
  el.addEventListener("focusin", pause);
  el.addEventListener("focusout", resume);
}

// Esc closes the newest toast (when no dialog is open: Esc belongs to the dialog then).
// Registered once per page, even if this module is bundled into more than one script.
const W = (typeof window !== "undefined" ? window : {}) as { __cbfToastKeys?: boolean };
if (typeof document !== "undefined" && !W.__cbfToastKeys) {
  W.__cbfToastKeys = true;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
    const newest = document.querySelector<HTMLElement>("#toasts > .toast:not([data-closing])");
    if (newest) closeToast(newest);
  });
}

// ---- Save buttons: the button that started a write shows its state ----
// A primary or submit button clicked just before api() gets "Saving…" → "Saved ✓" (2 s) → back to normal,
// or a shake on error. Opt out with data-no-save-state (e.g. buttons that only preview).
let lastClick: { btn: HTMLButtonElement; at: number } | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    const b = (e.target as Element | null)?.closest?.("button");
    if (b) lastClick = { btn: b as HTMLButtonElement, at: Date.now() };
  }, true);
  document.addEventListener("submit", (e) => {
    const b = (e as SubmitEvent).submitter;
    if (b instanceof HTMLButtonElement) lastClick = { btn: b, at: Date.now() };
  }, true);
}

function saveButton(): HTMLButtonElement | null {
  const c = lastClick;
  if (!c || Date.now() - c.at > 1500) return null;
  const b = c.btn;
  if (!b.isConnected || !b.offsetParent || b.matches(".btn-danger, .btn-ghost, .toast-x, [data-no-save-state]")) return null;
  if (!b.matches(".btn-primary, [type=submit]") || !b.classList.contains("btn")) return null;
  return b;
}

// The label is drawn by CSS ([data-save-state] in global.css) so the button's own text never changes:
// handlers may still read it after the save.
const pending = new WeakMap<HTMLButtonElement, { n: number; failed: boolean; timer?: number }>();

function saveStart(b: HTMLButtonElement): void {
  let s = pending.get(b);
  if (!s) pending.set(b, (s = { n: 0, failed: false }));
  if (s.n === 0) {
    clearTimeout(s.timer);
    s.failed = false;
    b.dataset.saveState = "saving";
  }
  s.n++;
}

function saveEnd(b: HTMLButtonElement, ok: boolean): void {
  const s = pending.get(b);
  if (!s) return;
  s.failed ||= !ok;
  if (--s.n > 0) return;
  if (s.failed) {
    delete b.dataset.saveState;
    pending.delete(b);
    b.classList.remove("btn-shake");
    void b.offsetWidth; // restart the animation
    b.classList.add("btn-shake");
    b.addEventListener("animationend", () => b.classList.remove("btn-shake"), { once: true });
    return;
  }
  b.dataset.saveState = "saved";
  s.timer = window.setTimeout(() => { delete b.dataset.saveState; pending.delete(b); }, 2000);
}

/** Toast the API error, or the success message. Returns true on success. */
export function report(r: ApiResult<unknown>, okMessage?: string): boolean {
  if (!r.ok) toast(r.message, "error");
  else if (okMessage) toast(okMessage);
  return r.ok;
}

function openDialog(message: string, confirmLabel: string, danger: boolean, field?: PromptField): Promise<string | null> {
  const dlg = document.getElementById("confirm-dialog") as HTMLDialogElement;
  dlg.querySelector("[data-msg]")!.textContent = message;
  const ok = dlg.querySelector<HTMLButtonElement>("[data-ok]")!;
  ok.textContent = confirmLabel;
  ok.classList.toggle("btn-danger", danger);
  ok.classList.toggle("btn-primary", !danger);
  const wrap = dlg.querySelector<HTMLElement>("[data-field]")!;
  const input = dlg.querySelector<HTMLInputElement>("[data-input]")!;
  wrap.hidden = !field;
  if (field) {
    dlg.querySelector("[data-field-label]")!.textContent = field.label;
    input.type = field.type ?? "text";
    input.inputMode = field.type === "number" ? "numeric" : "";
    input.placeholder = field.placeholder ?? "";
    input.value = field.value ?? "";
  }
  dlg.returnValue = "";
  dlg.showModal();
  if (field) input.select();
  // Enter in the field confirms (the form's first button is Cancel).
  const onKey = (e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); dlg.close("ok"); } };
  input.addEventListener("keydown", onKey);
  return new Promise((resolve) =>
    dlg.addEventListener("close", () => {
      input.removeEventListener("keydown", onKey);
      resolve(dlg.returnValue === "ok" ? input.value : null);
    }, { once: true }),
  );
}

export function confirmDialog(message: string, confirmLabel = "Confirm", danger = true): Promise<boolean> {
  if (!document.getElementById("confirm-dialog")) return Promise.resolve(window.confirm(message));
  return openDialog(message, confirmLabel, danger).then((v) => v !== null);
}

export type PromptField = { label: string; value?: string; type?: "text" | "number"; placeholder?: string };

/** Like window.prompt in the confirm dialog: the typed text, or null when cancelled. */
export function promptDialog(message: string, field: PromptField, confirmLabel = "OK", danger = false): Promise<string | null> {
  return openDialog(message, confirmLabel, danger, field);
}

let discarding = false;

/** Warn before leaving while `isDirty()` is true. */
export function guardUnsaved(isDirty: () => boolean): void {
  window.addEventListener("beforeunload", (e) => {
    if (!discarding && isDirty()) e.preventDefault();
  });
}

/** Save bars: <button data-discard> reloads the page, dropping unsaved changes (after a confirm). */
export function bindDiscardButtons(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-discard]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!(await confirmDialog("Discard your unsaved changes?", "Discard"))) return;
      discarding = true;
      location.reload();
    }),
  );
}

/** Reload the page and show `message` as a toast once it has loaded. */
export function reloadWith(message: string): void {
  sessionStorage.setItem("cbf_flash", message);
  location.reload();
}

export function showFlash(): void {
  const msg = sessionStorage.getItem("cbf_flash");
  if (msg) {
    sessionStorage.removeItem("cbf_flash");
    toast(msg);
  }
}

/** Copy buttons: <button data-copy="text">. Shows a tick for a moment (CSS: [data-copied]). */
export function bindCopyButtons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-copy]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy ?? "");
        b.setAttribute("data-copied", "");
        const label = b.getAttribute("aria-label");
        if (label) b.setAttribute("aria-label", "Copied");
        setTimeout(() => { b.removeAttribute("data-copied"); if (label) b.setAttribute("aria-label", label); }, 1500);
      } catch {
        toast("Couldn't copy", "error");
      }
    }),
  );
}
