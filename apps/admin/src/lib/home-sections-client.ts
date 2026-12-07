// Homepage → Sections (browser): read a section form into the API body, and the
// small live bits of the form (link picker, product source/sort, rows summary).
import { homeRowsSummary } from "@crossbow/core/homeSections";
import { uploaderValue } from "./image-uploader.ts";
import { dhakaInputToIso } from "./coupons.ts";

type Json = Record<string, unknown>;
// The DOM lib here rejects HTMLSelectElement as a querySelector type argument (as in courier-client.ts): cast.
const pick = (root: { querySelector(q: string): unknown }, q: string) => root.querySelector(q) as HTMLSelectElement | null;

function setPath(obj: Json, path: string, value: unknown) {
  const parts = path.split(".");
  let cur: Json | unknown[] = obj;
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    const key: string | number = /^\d+$/.test(part) ? Number(part) : part;
    const holder = cur as Record<string | number, unknown>;
    if (last) holder[key] = value;
    else {
      holder[key] ??= /^\d+$/.test(parts[i + 1]!) ? [] : {};
      cur = holder[key] as Json;
    }
  });
}

function readLink(el: HTMLElement): { type: string; target: string } | null {
  const type = pick(el, "[data-link-type]")!.value;
  if (!type) return null;
  const input = pick(el, `[data-link-target=${type}] input, [data-link-target=${type}] select`)!;
  return { type, target: input.value.trim() };
}

/** The form as { type, title, subtitle, visible, startsAt, endsAt, config }. */
export function readSectionForm(form: HTMLFormElement, visible: boolean): Json {
  const body: Json = { type: form.dataset.type, visible, config: {} };
  form.querySelectorAll<HTMLElement>("[data-f]").forEach((el) => {
    // Skip fields of hidden product-source groups (they'd only confuse the check).
    if (el.closest("[data-for-source][hidden]")) return;
    const path = el.dataset.f!;
    const kind = el.dataset.k ?? "text";
    const input = el as HTMLInputElement;
    let v: unknown;
    if (kind === "bool") v = input.checked;
    else if (kind === "num") v = input.value === "" ? null : Number(input.value);
    else if (kind === "date") v = dhakaInputToIso(input.value);
    else if (kind === "img") v = uploaderValue(el.dataset.uploaderId!)[0]?.key ?? "";
    else if (kind === "link") v = readLink(el);
    else v = input.value === "" && (path === "subtitle" || path === "config.filterSection") ? null : input.value;
    setPath(body, path, v);
  });
  return body;
}

/** Live parts of every section form on the page. */
export function initSectionForms(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-link]").forEach((el) => {
    const sel = pick(el, "[data-link-type]")!;
    const sync = () => el.querySelectorAll<HTMLElement>("[data-link-target]").forEach((d) => (d.hidden = d.dataset.linkTarget !== sel.value));
    sel.addEventListener("change", sync);
  });
  root.querySelectorAll<HTMLFormElement>("form[data-section-form]").forEach((form) => {
    const source = pick(form, "[data-source]");
    const sort = pick(form, "[data-sort]");
    if (source && sort) {
      const sync = () => {
        form.querySelectorAll<HTMLElement>("[data-for-source]").forEach((d) => (d.hidden = d.dataset.forSource !== source.value));
        for (const o of [...sort.options]) {
          const off = !!o.dataset.only && o.dataset.only !== source.value;
          o.hidden = o.disabled = off;
        }
        if (sort.selectedOptions[0]?.disabled) sort.value = source.value === "collection" ? "featured" : source.value === "on_sale" ? "discount" : "newest";
      };
      source.addEventListener("change", sync);
      sync();
    }
    const rows = form.querySelector<HTMLElement>("[data-rows]");
    if (rows) {
      const d = pick(rows, "[data-f='config.desktopRows']")!;
      const p = pick(rows, "[data-f='config.phoneRows']")!;
      const out = rows.querySelector<HTMLElement>("[data-rows-summary]")!;
      const paint = () => (out.textContent = homeRowsSummary({ desktopRows: Number(d.value), phoneRows: Number(p.value) }));
      d.addEventListener("change", paint);
      p.addEventListener("change", paint);
    }
  });
}
