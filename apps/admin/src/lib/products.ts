export const PRODUCT_ERRORS = {
  not_found: [404, "Product not found."],
  slug_taken: [409, "Another product already uses this slug."],
  sku_taken: [409, "One of the SKUs is used by another product."],
  category_not_found: [400, "Pick a category."],
  conflict: [409, "Stock changed meanwhile (an order was confirmed). Reload and try again."],
} as const;

export const AUDIENCE_LABEL = { men: "Men", women: "Women", unisex: "Unisex" } as const;
export const PRODUCT_STATUS_CLASS = { active: "border-ink text-ink", draft: "border-line text-muted", archived: "border-line bg-canvas text-muted line-through" } as const;
