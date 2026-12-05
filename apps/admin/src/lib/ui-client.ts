// Browser helpers shared by admin pages: JSON API calls, toasts, confirm dialog, unsaved-changes guard.
// Runs in the browser: never import db code or zod here.

export type ApiResult<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string; message: string; fields?: Record<string, string> };

export async function api<T = Record<string, unknown>>(url: string, body?: unknown, method = "POST"): Promise<ApiResult<T>> {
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

export function toast(message: string, kind: "ok" | "error" = "ok"): void {
  const box = document.getElementById("toasts");
  if (!box) return;
  const el = document.createElement("div");
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.className = kind === "error" ? "toast toast-error" : "toast";
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), kind === "error" ? 6000 : 3000);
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
