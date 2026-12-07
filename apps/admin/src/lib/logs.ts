// Activity log page helpers: action groups for the filter, target links, before/after diff.

export const ACTION_GROUPS = [
  ["order.", "Orders"], ["product.", "Products"], ["stock.", "Stock"], ["category.", "Categories"], ["size_chart.", "Size charts"],
  ["section.", "Section cards"], ["hero.", "Homepage slides"], ["home.", "Homepage sections"], ["collection.", "Collections"], ["nav.", "Navigation"], ["settings.", "Settings"], ["coupon.", "Coupons"],
  ["customer.", "Customers"], ["message.", "Messages"], ["admin.", "Team"], ["account.", "My account"], ["media.", "Images"], ["data.", "Export / delete"],
] as const;

/** "order:CBF-7K2Q" → /orders/CBF-7K2Q. Null when there's no page for it. */
export function targetHref(target: string): string | null {
  const i = target.indexOf(":");
  const kind = i < 0 ? target : target.slice(0, i);
  const id = i < 0 ? "" : target.slice(i + 1);
  const numeric = /^\d+$/.test(id);
  switch (kind) {
    case "order": return `/orders/${encodeURIComponent(id)}`;
    case "product": return numeric ? `/products/${id}` : null;
    case "coupon": return `/coupons/${encodeURIComponent(id)}`;
    case "admin": return numeric ? `/team/${id}` : null;
    case "size_chart": return numeric ? `/size-charts/${id}` : null;
    case "phone": return `/customers?tab=lookup&phone=${encodeURIComponent(id)}`;
    case "category": case "categories": case "section": return "/categories";
    case "hero": case "home": return "/hero";
    case "settings": return "/settings";
    case "collection": return numeric ? `/collections/${id}` : null;
    case "nav": return "/navigation";
    case "message": return "/messages";
    default: return null;
  }
}

export interface DiffLine { key: string; before: string; after: string; changed: boolean }

const show = (v: unknown) => (v === undefined ? "—" : JSON.stringify(v, null, 1).replace(/\n\s*/g, " "));

/** Top-level keys of before/after side by side; unchanged keys are kept but marked. */
export function diffLines(before: unknown, after: unknown): DiffLine[] {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObj(before) && !isObj(after)) {
    return before === null && after === null ? [] : [{ key: "value", before: show(before ?? undefined), after: show(after ?? undefined), changed: true }];
  }
  const b = isObj(before) ? before : {};
  const a = isObj(after) ? after : {};
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].map((key) => {
    const x = show(b[key]);
    const y = show(a[key]);
    return { key, before: x, after: y, changed: x !== y };
  });
}

/** YYYY-MM-DD (Dhaka) → UTC ISO at that day's start (+days). */
export function dhakaDayIso(day: string | null, plusDays = 0): string | undefined {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return undefined;
  return new Date(Date.parse(`${day}T00:00:00Z`) - 6 * 3600_000 + plusDays * 86_400_000).toISOString();
}
