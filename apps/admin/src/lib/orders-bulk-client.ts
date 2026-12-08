// Orders list: row checkboxes + the sticky bulk bar (browser). Never import db code or zod here.
// The server re-checks every rule (bulkUpdateOrderStatus); the checks here only explain up front
// which selected orders block an action.
import { ORDER_STATUS_TRANSITIONS, type OrderStatus } from "@crossbow/core/constants";
import { STATUS_LABEL } from "./orders-ui.ts";
import { api, confirmDialog } from "./ui-client.ts";

interface Picked { no: string; status: OrderStatus; courier: boolean; booked: boolean }
type BulkResult = { orderNo: string; ok: boolean; error?: string };

const RESULT_KEY = "cbf_bulk_result";
const ERROR_TEXT: Record<string, string> = {
  not_found: "not found",
  invalid_transition: "status changed meanwhile",
  conflict: "someone else changed it just now",
  insufficient_stock: "not enough stock",
  courier_required: "no courier yet",
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const listNos = (nos: string[]) => (nos.length <= 12 ? nos.join(", ") : `${nos.slice(0, 12).join(", ")} and ${nos.length - 12} more`);

export function initOrdersBulk(): void {
  const bar = document.getElementById("bulk-bar");
  const box = document.getElementById("bulk-result");
  if (!bar || !box) return;
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>("input[data-pick]")];
  const selected = (): Picked[] => {
    const seen = new Map<string, Picked>();
    for (const b of boxes()) {
      if (!b.checked || seen.has(b.dataset.pick!)) continue;
      seen.set(b.dataset.pick!, { no: b.dataset.pick!, status: b.dataset.status as OrderStatus, courier: b.dataset.courier === "1", booked: b.dataset.booked === "1" });
    }
    return [...seen.values()];
  };

  // ---- messages above the list ----
  const show = (html: string, tone: "ok" | "warn") => {
    box.innerHTML = `<div class="${tone === "ok" ? "card p-4 text-sm" : "alert-danger text-sm"}" role="status">${html}
      <button type="button" class="link ml-2 text-xs" data-dismiss>Dismiss</button></div>`;
    box.hidden = false;
    box.querySelector("[data-dismiss]")!.addEventListener("click", () => { box.hidden = true; });
    box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const saved = sessionStorage.getItem(RESULT_KEY);
  if (saved) {
    sessionStorage.removeItem(RESULT_KEY);
    const { label, results } = JSON.parse(saved) as { label: string; results: BulkResult[] };
    const failed = results.filter((r) => !r.ok);
    const done = results.length - failed.length;
    show(
      `<strong>${esc(label)}: ${done} done${failed.length ? `, ${failed.length} failed` : ""}.</strong>` +
        (failed.length ? `<ul class="mt-1.5 list-disc pl-5">${failed.map((f) => `<li><a class="link" href="/orders/${encodeURIComponent(f.orderNo)}">${esc(f.orderNo)}</a>: ${esc(ERROR_TEXT[f.error ?? ""] ?? f.error ?? "failed")}</li>`).join("")}</ul>` : ""),
      failed.length ? "warn" : "ok",
    );
  }

  // ---- what blocks each action ----
  const blockers = (action: string, picked: Picked[]): string[] => {
    if (action === "courier") {
      return picked.filter((p) => !["confirmed", "packed"].includes(p.status) || p.booked)
        .map((p) => (p.booked ? `${p.no} is already booked` : `${p.no} is ${STATUS_LABEL[p.status]}`));
    }
    const to = action as OrderStatus;
    return picked.flatMap((p) => {
      if (!ORDER_STATUS_TRANSITIONS[p.status].includes(to)) return [`${p.no} is ${STATUS_LABEL[p.status]}`];
      if (to === "shipped" && !p.courier) return [`${p.no} has no courier yet`];
      return [];
    });
  };

  const statusBtns = [...bar.querySelectorAll<HTMLButtonElement>("[data-bulk-status]")];
  const courierBtn = bar.querySelector<HTMLButtonElement>("[data-bulk-courier]");
  const refresh = () => {
    const picked = selected();
    bar.hidden = picked.length === 0;
    bar.querySelector("[data-bulk-count]")!.textContent = String(picked.length);
    for (const b of [...statusBtns, ...(courierBtn ? [courierBtn] : [])]) {
      const reasons = blockers(b.dataset.bulkStatus ?? "courier", picked);
      b.setAttribute("aria-disabled", reasons.length ? "true" : "false");
      b.title = reasons.length ? `Blocked by: ${reasons.join("; ")}` : "";
    }
    const all = boxes();
    document.querySelectorAll<HTMLInputElement>("[data-pick-all]").forEach((a) => {
      const n = new Set(all.filter((b) => b.checked).map((b) => b.dataset.pick)).size;
      const total = new Set(all.map((b) => b.dataset.pick)).size;
      a.checked = n > 0 && n === total;
      a.indeterminate = n > 0 && n < total;
    });
  };

  document.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.matches("[data-pick-all]")) boxes().forEach((b) => { b.checked = t.checked; });
    else if (t.matches("[data-pick]")) boxes().filter((b) => b.dataset.pick === t.dataset.pick).forEach((b) => { b.checked = t.checked; }); // phone + table copies
    else return;
    refresh();
  });
  bar.querySelector("[data-bulk-clear]")!.addEventListener("click", () => {
    boxes().forEach((b) => { b.checked = false; });
    refresh();
  });

  const blockedMsg = (label: string, reasons: string[]) =>
    show(`<strong>Can't ${esc(label.toLowerCase())} for all selected orders.</strong> Untick these first:<ul class="mt-1.5 list-disc pl-5">${reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`, "warn");

  // ---- status ----
  for (const b of statusBtns) {
    b.addEventListener("click", async () => {
      const to = b.dataset.bulkStatus as OrderStatus;
      const label = `Mark ${STATUS_LABEL[to].toLowerCase()}`;
      const picked = selected();
      const reasons = blockers(to, picked);
      if (reasons.length) return blockedMsg(label, reasons);
      const nos = picked.map((p) => p.no);
      const stockNote = to === "confirmed" ? "\nStock is taken for each order now." : "";
      if (!(await confirmDialog(`${label}: ${nos.length} order${nos.length === 1 ? "" : "s"}?\n\n${listNos(nos)}${stockNote}`, label, false))) return;
      const r = await api<{ results: BulkResult[] }>("/api/orders/bulk-status", { orderNos: nos, status: to });
      if (!r.ok) return show(esc(r.message), "warn");
      sessionStorage.setItem(RESULT_KEY, JSON.stringify({ label, results: r.results }));
      location.reload();
    });
  }

  // ---- courier: the existing Send to courier page, these orders ticked and previewed ----
  courierBtn?.addEventListener("click", () => {
    const picked = selected();
    const reasons = blockers("courier", picked);
    if (reasons.length) return blockedMsg("Send to courier", reasons);
    location.href = `/orders/send?no=${encodeURIComponent(picked.map((p) => p.no).join(","))}`;
  });

  // ---- print (new tab) and export ----
  bar.querySelectorAll<HTMLButtonElement>("[data-bulk-print]").forEach((b) =>
    b.addEventListener("click", () => {
      const nos = selected().map((p) => p.no);
      window.open(`/orders/print?type=${b.dataset.bulkPrint}&no=${encodeURIComponent(nos.join(","))}`, "_blank", "noopener");
    }),
  );
  bar.querySelector("[data-bulk-export]")?.addEventListener("click", async () => {
    const nos = selected().map((p) => p.no);
    if (!(await confirmDialog(`Export ${nos.length} order${nos.length === 1 ? "" : "s"} to CSV (full customer data)?\n\n${listNos(nos)}`, "Export", false))) return;
    const form = bar.querySelector<HTMLFormElement>("[data-bulk-export-form]")!;
    (form.elements.namedItem("nos") as HTMLInputElement).value = nos.join(",");
    form.submit();
  });

  refresh();
}
