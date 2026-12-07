// Error messages for the collection and navigation APIs (server only).
export const COLLECTION_ERRORS = {
  not_found: [404, "Collection not found."],
  slug_taken: [409, "Another collection already uses this web address."],
  bad_category: [400, "That category no longer exists."],
  bad_product: [400, "A product in the list no longer exists. Reload and try again."],
} as const;

export const NAV_ERRORS = {
  not_found: [404, "Menu item not found."],
  bad_target: [400, "That category or collection no longer exists."],
  too_many: [409, "The menu already has 30 items. Delete one first."],
  mismatch: [409, "The menu changed meanwhile. Reload and try again."],
} as const;
