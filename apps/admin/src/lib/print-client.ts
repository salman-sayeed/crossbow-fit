// Print page (browser): paper choice (remembered), auto print dialog, optional "mark as packed after printing".
import { api, confirmDialog } from "./ui-client.ts";

const PAGE: Record<string, string> = {
  "invoices:a5": "@page { size: A5; margin: 10mm; } :root { --invoice-w: 148mm; }",
  "invoices:a4": "@page { size: A4; margin: 12mm; } :root { --invoice-w: 186mm; }",
  "labels:a4": "@page { size: A4; margin: 0; }",
  "labels:thermal": "@page { size: 100mm 150mm; margin: 0; }",
};

export function initPrintPage(): void {
  const body = document.body;
  const type = body.dataset.type === "labels" ? "labels" : "invoices";
  const key = `cbf_print_${type}`;
  const select = document.querySelector("[data-paper-select]") as unknown as HTMLSelectElement;
  const status = document.querySelector<HTMLElement>("[data-print-status]")!;
  const apply = (paper: string) => {
    if (!PAGE[`${type}:${paper}`]) return;
    body.dataset.paper = paper;
    select.value = paper;
    document.getElementById("page-size")!.textContent = PAGE[`${type}:${paper}`]!;
  };
  apply(localStorage.getItem(key) ?? body.dataset.paper ?? "");
  select.addEventListener("change", () => {
    localStorage.setItem(key, select.value);
    apply(select.value);
  });
  document.querySelector("[data-print]")!.addEventListener("click", () => window.print());

  // "Mark as packed after printing": after the dialog closes (printed or not), ask once.
  const pack = document.querySelector<HTMLInputElement>("[data-pack-after]");
  const confirmed = JSON.parse(body.dataset.confirmed ?? "[]") as string[];
  window.addEventListener("afterprint", () => {
    if (!pack?.checked || !confirmed.length) return;
    // Give the print dialog a moment to close before asking.
    setTimeout(async () => {
      if (!(await confirmDialog(`Did it print? Mark ${confirmed.length} order${confirmed.length === 1 ? "" : "s"} as packed:\n${confirmed.join(", ")}`, "Mark packed", false))) return;
      const r = await api<{ results: { orderNo: string; ok: boolean; error?: string }[] }>("/api/orders/bulk-status", { orderNos: confirmed, status: "packed" });
      if (!r.ok) { status.textContent = r.message; return; }
      const failed = r.results.filter((x) => !x.ok);
      status.textContent = `Packed: ${r.results.length - failed.length} done${failed.length ? `, ${failed.length} failed (${failed.map((f) => `${f.orderNo}: ${f.error}`).join(", ")})` : ""}.`;
      pack.checked = false;
      pack.disabled = true;
    }, 300);
  });

  // Open the print dialog once images (badge) and fonts are ready.
  if (JSON.parse(body.dataset.orders ?? "[]").length) {
    const go = () => document.fonts.ready.then(() => setTimeout(() => window.print(), 200));
    if (document.readyState === "complete") go();
    else window.addEventListener("load", go, { once: true });
  }
}
