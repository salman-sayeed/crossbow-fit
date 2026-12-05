// Browser helpers for "Send to courier" (order page + bulk page). No db code, no secrets: everything goes through /api.
import { api } from "./ui-client.ts";

export interface Loc { cityId: number; zoneId: number; areaId: number | null; label: string }
export interface Preview {
  orderNo: string; status: string; name: string; phone: string; address: string; codAmount: number; weightGrams: number;
  note: string; description: string; location: Loc | null; locationSource: "saved" | "resolved" | "none"; blocked: string | null;
}

const cache = new Map<string, Promise<{ id: number; name: string }[]>>();
function list(q: string): Promise<{ id: number; name: string }[]> {
  if (!cache.has(q)) {
    cache.set(q, fetch(`/api/courier/carrybee/locations${q}`, { headers: { accept: "application/json" } })
      .then((r) => r.json() as Promise<{ ok: boolean; items?: { id: number; name: string }[] }>)
      .then((j) => j.items ?? [])
      .catch(() => { cache.delete(q); return []; }));
  }
  return cache.get(q)!;
}

const sel = (root: ParentNode, k: string) => root.querySelector(`select[data-loc="${k}"]`) as unknown as HTMLSelectElement;
function fill(s: HTMLSelectElement, items: { id: number; name: string }[], value: number | null, empty: string) {
  s.replaceChildren(new Option(empty, ""), ...items.map((i) => new Option(i.name, String(i.id), false, i.id === value)));
  s.disabled = items.length === 0;
}

/** City / zone / area selects inside `root` (select[data-loc=city|zone|area]), preselected from `initial`. */
export async function setupLocation(root: ParentNode, initial: Loc | null): Promise<void> {
  const city = sel(root, "city"), zone = sel(root, "zone"), area = sel(root, "area");
  fill(city, await list(""), initial?.cityId ?? null, "City…");
  const loadZones = async (z: number | null) => fill(zone, city.value ? await list(`?city=${city.value}`) : [], z, "Zone…");
  const loadAreas = async (a: number | null) => fill(area, city.value && zone.value ? await list(`?city=${city.value}&zone=${zone.value}`) : [], a, "Area (optional)…");
  await loadZones(initial?.zoneId ?? null);
  await loadAreas(initial?.areaId ?? null);
  city.onchange = async () => { await loadZones(null); await loadAreas(null); };
  zone.onchange = () => loadAreas(null);
}

export function readLocation(root: ParentNode): Loc | null {
  const city = sel(root, "city"), zone = sel(root, "zone"), area = sel(root, "area");
  if (!city.value || !zone.value) return null;
  const name = (s: HTMLSelectElement) => (s.value ? s.selectedOptions[0]?.text ?? "" : "");
  return { cityId: Number(city.value), zoneId: Number(zone.value), areaId: area.value ? Number(area.value) : null, label: [name(city), name(zone), name(area)].filter(Boolean).join(" › ") };
}

export const preview = (orderNo: string, provider: string) => api<{ preview: Preview }>(`/api/orders/${orderNo}/courier/preview`, { provider });
export const book = (orderNo: string, body: { provider: string; weightGrams: number; note: string | null; location: Loc | null }) =>
  api<{ consignmentId: string; deliveryFee: number | null; codFee: number | null }>(`/api/orders/${orderNo}/courier/book`, body);

/** "0.5" kg → 500 g (1–25000), or null. */
export function grams(kg: string): number | null {
  const n = Math.round(Number(kg) * 1000);
  return Number.isFinite(n) && n >= 1 && n <= 25_000 ? n : null;
}
