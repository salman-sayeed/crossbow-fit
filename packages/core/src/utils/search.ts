// Search words for product names. Pure: also used by scripts/seed-dev.

/**
 * Lowercase words of a product name, as stored in product_search_terms.
 * Apostrophes are dropped ("Men's" → "mens"); anything else that isn't a letter
 * or digit splits words.
 */
export function searchTerms(text: string): string[] {
  const words = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0 && w.length <= 40);
  return [...new Set(words)].slice(0, 20);
}
