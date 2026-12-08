// Size order for tables: clothing letters (XS … 5XL) in order, then numbers, then anything else A–Z.
const LETTER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "XXXL", "3XL", "4XL", "5XL"];
const RANK: Record<string, number> = { XXL: LETTER.indexOf("2XL"), XXXL: LETTER.indexOf("3XL") };

function rank(size: string): [number, number, string] {
  const s = size.trim().toUpperCase();
  if (!s) return [3, 0, ""];
  const i = RANK[s] ?? LETTER.indexOf(s);
  if (i >= 0) return [0, i, s];
  const n = Number.parseFloat(s);
  if (Number.isFinite(n)) return [1, n, s];
  return [2, 0, s];
}

export function compareSizes(a: string, b: string): number {
  const [ga, na, sa] = rank(a);
  const [gb, nb, sb] = rank(b);
  return ga - gb || na - nb || sa.localeCompare(sb);
}

/** Label for an empty size (one-size products). */
export const sizeLabel = (s: string) => s.trim() || "One size";
