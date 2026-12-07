/**
 * Database functions the STOREFRONT may use. Read-only catalog access plus
 * placing and tracking orders. Nothing here exposes staff data.
 *
 * The store app's astro.config blocks imports of "@crossbow/core/db/admin".
 */
export { type Database, getDb, pingDb } from "./client.ts";
export {
  listProducts,
  listActiveProducts,
  getProductBySlug,
  getProductPage,
  getRelatedProducts,
  searchActiveProducts,
  type StoreProduct,
  type ListProductsOptions,
  type SearchResult,
  type ListedProduct,
  type ListedVariant,
  type ListProductsInput,
  type ProductListing,
  type ListingCategory,
  type ListingSort,
  type ProductPage,
  type ColorSibling,
  type ProductImage,
  type RelatedProductsInput,
} from "./products.ts";
export { getSizeChart, type SizeChart } from "./sizeCharts.ts";
export { listCategories, isDeletedCategorySlug, type Category } from "./categories.ts";
export { getSectionCards, type SectionCard } from "./sections.ts";
export { getHomePage, type FeaturedDrop, type HomePage, type HomeSection, type HeroSlide, type HomeCategory } from "./home.ts";
export {
  createOrder,
  findOrderByIdempotencyKey,
  getOrderForTracking,
  getPlacedOrder,
  requestCancellation,
  type CancellationResult,
  type TrackedItem,
  type CreateOrderResult,
  type CreateOrderError,
  type OrderProblemLine,
  type PlacedOrder,
  type TrackedOrder,
} from "./orders.ts";
export { validateCart, type ValidatedCartLine } from "./cart.ts";
export { validateCoupon, validateCouponForCart, type CouponCheck, type CouponRejection } from "./coupons.ts";
export { getSitemapEntries, type SitemapEntries } from "./sitemap.ts";
export { getSettings, getPublicSettings, type PublicSettings } from "./settings.ts";
export { getCollectionBySlug, collectionListingInput, type Collection } from "./collections.ts";
export { getStoreNav, type NavLink } from "./navigation.ts";
export { createContactMessage, type NewContactMessage } from "./contactMessages.ts";
