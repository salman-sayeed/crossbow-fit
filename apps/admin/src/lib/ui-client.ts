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
  el.className = `rounded-md border px-3 py-2 text-sm bg-bg ${kind === "error" ? "border-accent text-accent" : "border-ink"}`;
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

export function confirmDialog(message: string, confirmLabel = "Confirm", danger = true): Promise<boolean> {
  const dlg = document.getElementById("confirm-dialog") as HTMLDialogElement | null;
  if (!dlg) return Promise.resolve(window.confirm(message));
  dlg.querySelector("[data-msg]")!.textContent = message;
  const ok = dlg.querySelector<HTMLButtonElement>("[data-ok]")!;
  ok.textContent = confirmLabel;
  ok.classList.toggle("btn-danger", danger);
  ok.classList.toggle("btn-primary", !danger);
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true }));
}

/** Warn before leaving while `isDirty()` is true. */
export function guardUnsaved(isDirty: () => boolean): void {
  window.addEventListener("beforeunload", (e) => {
    if (isDirty()) e.preventDefault();
  });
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

/** Copy buttons: <button data-copy="text">. */
export function bindCopyButtons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-copy]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy ?? "");
        toast("Copied");
      } catch {
        toast("Couldn't copy", "error");
      }
    }),
  );
}
