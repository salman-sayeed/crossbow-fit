/**
 * Database functions the STOREFRONT may use. Read-only catalog access plus
 * placing and tracking orders. Nothing here exposes staff data.
 *
 * The store app's astro.config blocks imports of "@crossbow/core/db/admin".
 */
export { type Database, getDb, pingDb } from "./client.ts";
export {
  listActiveProducts,
  getProductBySlug,
  searchActiveProducts,
  type StoreProduct,
  type ListProductsOptions,
  type SearchResult,
} from "./products.ts";
export { listCategories, type Category } from "./categories.ts";
export {
  createOrder,
  getOrderForTracking,
  type CreateOrderResult,
  type CreateOrderError,
  type TrackedOrder,
} from "./orders.ts";
export { getSettings, getPublicSettings, type PublicSettings } from "./settings.ts";
