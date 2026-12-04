/**
 * Database functions for the ADMIN app: everything the store has, plus writes.
 * Never import this from apps/store (the store build fails if you do).
 * Permission checks happen in the admin routes (requirePermission) before calling these.
 */
export * from "./store.ts";
export { type Actor } from "./client.ts";
export { createProduct, updateProduct, archiveProduct, type ProductWriteResult, type ProductWriteError } from "./products.ts";
export {
  createSizeChart,
  updateSizeChart,
  deleteSizeChart,
  attachSizeChart,
  type SizeChartWriteResult,
  type AttachSizeChartResult,
} from "./sizeCharts.ts";
export { listSectionCards, setSectionCards, type AdminSectionCard, type SetSectionCardsResult } from "./sections.ts";
export { upsertCategory, type UpsertCategoryResult } from "./categories.ts";
export {
  listHeroSlides,
  createHeroSlide,
  updateHeroSlide,
  deleteHeroSlide,
  reorderHeroSlides,
  setHomeCategories,
  type AdminHeroSlide,
  type HeroSlideWriteResult,
  type ReorderHeroResult,
  type SetHomeCategoriesResult,
} from "./home.ts";
export {
  listOrders,
  getOrder,
  updateOrderStatus,
  addCallNote,
  verifyPayment,
  resolveCancelRequest,
  type CancelRequest,
  type ResolveCancelResult,
  type AdminOrder,
  type OrderSummary,
  type ListOrdersOptions,
  type UpdateStatusResult,
  type VerifyPaymentResult,
} from "./orders.ts";
export {
  findAdminByEmail,
  createSession,
  getSession,
  deleteSession,
  deleteSessionsForAdmin,
  type Admin,
  type AdminWithHash,
} from "./admins.ts";
export { updateSettings } from "./settings.ts";
export {
  getCouponByCode,
  createCoupon,
  updateCoupon,
  deactivateCoupon,
  type Coupon,
  type CouponWriteResult,
} from "./coupons.ts";
export { logActivity, type ActivityEntry } from "./activityLogs.ts";
export { cleanupExpired, type CleanupResult } from "./maintenance.ts";
