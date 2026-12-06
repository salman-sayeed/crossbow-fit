export const PRODUCT_ERRORS = {
  not_found: [404, "Product not found."],
  slug_taken: [409, "Another product already uses this slug."],
  sku_taken: [409, "One of the SKUs is used by another product."],
  category_not_found: [400, "Pick a category."],
  conflict: [409, "Stock changed meanwhile (an order was confirmed). Reload and try again."],
} as const;

export const AUDIENCE_LABEL = { men: "Men", women: "Women", unisex: "Unisex" } as const;
// Pill tones (.pill-* in global.css).
export const PRODUCT_STATUS_CLASS = { active: "pill-dot pill-green", draft: "pill-dot pill-outline", archived: "pill-gray line-through" } as const;
