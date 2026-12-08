/**
 * Database functions for the ADMIN app: everything the store has, plus writes.
 * Never import this from apps/store (the store build fails if you do).
 * Permission checks happen in the admin routes (requirePermission) before calling these.
 */
export * from "./store.ts";
export { type Actor } from "./client.ts";
export {
  createProduct,
  updateProduct,
  archiveProduct,
  deleteProduct,
  productHasOrders,
  type DeleteProductResult,
  type ProductWriteResult,
  type ProductWriteError,
} from "./products.ts";
export {
  createSizeChart,
  updateSizeChart,
  deleteSizeChart,
  attachSizeChart,
  type SizeChartWriteResult,
  type AttachSizeChartResult,
} from "./sizeCharts.ts";
export {
  listHomeSections,
  createHomeSection,
  updateHomeSection,
  setHomeSectionVisible,
  deleteHomeSection,
  reorderHomeSections,
  type HomeSectionRecord,
  type HomeSectionWriteResult,
} from "./homeSections.ts";
export { listSectionCards, removeSectionCard, setSectionCards, type AdminSectionCard, type SetSectionCardsResult } from "./sections.ts";
export {
  upsertCategory,
  deleteCategory,
  getCategoryDeleteImpact,
  type UpsertCategoryResult,
  type DeleteCategoryResult,
  type CategoryDeleteImpact,
} from "./categories.ts";
export {
  listAdminProducts,
  searchProductsForOrder,
  type OrderProductPick,
  getAdminProduct,
  listColorGroups,
  setProductHot,
  updateStock,
  restockProduct,
  type RestockResult,
  duplicateProduct,
  listSizeCharts,
  listProductsForChart,
  reorderCategories,
  type AdminProduct,
  type AdminProductSummary,
  type AdminVariant,
  type SizeChartSummary,
  type UpdateStockResult,
} from "./catalog.ts";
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
  getOrderDashboard,
  countOrdersNeedingAction,
  setCourier,
  markCodCollected,
  editOrderItems,
  findVariantBySku,
  dhakaDayStart,
  EDITABLE_ORDER_STATUSES,
  type OrderDashboard,
  type CodCollectedResult,
  type EditOrderItemsResult,
  type VariantPick,
  createManualOrder,
  getOrdersByNo,
  bulkUpdateOrderStatus,
  MAX_BULK_ORDERS,
  type BulkStatusResult,
  quoteManualOrder,
  type ManualOrderResult,
  type ManualQuoteResult,
  type ManualOrderError,
} from "./orders.ts";
export {
  findAdminByEmail,
  createSession,
  getSession,
  deleteSession,
  deleteSessionsForAdmin,
  type Admin,
  type AdminWithHash,
  getAdminNames,
} from "./admins.ts";
export {
  listTeam,
  getTeamMember,
  createTeamMember,
  updateTeamMember,
  setTeamMemberActive,
  resetTeamMemberPassword,
  updateOwnName,
  changeOwnPassword,
  type TeamError,
  type TeamResult,
} from "./team.ts";
export {
  getCustomerHistory,
  getLastOrderContact,
  type LastOrderContact,
  listBlockedPhones,
  blockPhone,
  unblockPhone,
  type CustomerHistory,
  type BlockedPhone,
  type BlockResult,
} from "./customers.ts";
export { updateSettings, getLastChanges, type SettingsChange } from "./settings.ts";
export {
  getCouponByCode,
  listCoupons,
  couponStatus,
  COUPON_STATUSES,
  type CouponStatus,
  createCoupon,
  updateCoupon,
  deactivateCoupon,
  type Coupon,
  type CouponWriteResult,
} from "./coupons.ts";
export { logActivity, listActivity, listActivityPeople, type ActivityEntry, type ActivityRow, type ActivityFilter } from "./activityLogs.ts";
export { cleanupExpired, type CleanupResult } from "./maintenance.ts";
export {
  getReport,
  resolveReportRange,
  dhakaToday,
  REPORT_RANGES,
  SOLD_STATUSES,
  type Report,
  type ReportRange,
  type ReportRangeId,
} from "./reports.ts";
export {
  exportOrdersChunk,
  exportOrdersByNo,
  exportProductsChunk,
  logExport,
  csvLine,
  ORDER_EXPORT_COLUMNS,
  PRODUCT_EXPORT_COLUMNS,
  type ExportCursor,
} from "./exports.ts";
export {
  listContactMessages,
  countNewContactMessages,
  setContactMessageStatus,
  type ContactMessage,
  type ListContactMessagesOptions,
} from "./contactMessages.ts";
export {
  listIntegrationRows,
  getIntegrationRow,
  setIntegrationEnabled,
  setIntegrationConfig,
  setDefaultCourier,
  breakerState,
  defaultIntegrationRow,
  type IntegrationRow,
  type BreakerState,
} from "./integrations.ts";
export { getLatestPhoneCheck } from "./phoneChecks.ts";
export { getCourierOrders, listCourierEvents, BOOKABLE_STATUSES, type CourierOrder } from "./courierOrders.ts";
export {
  listCollections,
  getCollection,
  listCollectionOptions,
  countCollectionFilter,
  createCollection,
  updateCollection,
  setCollectionProducts,
  getCollectionDeleteImpact,
  deleteCollection,
  type AdminCollection,
  type AdminCollectionSummary,
  type CollectionDeleteImpact,
  type CollectionProduct,
  type CollectionWriteResult,
} from "./collections.ts";
export {
  listNavItems,
  isNavItemLive,
  createNavItem,
  updateNavItem,
  setNavItemVisible,
  deleteNavItem,
  reorderNavItems,
  type NavItem,
  type NavWriteResult,
} from "./navigation.ts";
export {
  savePushSubscription,
  listPushDevices,
  deletePushSubscription,
  getNotificationPrefs,
  setNotificationPrefs,
  MAX_PUSH_DEVICES,
  type PushDevice,
} from "./push.ts";
export { getOrderFinance, setOrderFees, getProfitReport, type OrderFinance, type OrderFinanceLine, type ProfitReport } from "./finance.ts";
export { listExpenses, createExpense, updateExpense, deleteExpense, monthBounds, monthsBack, type Expense, type ExpenseMonth } from "./expenses.ts";
export { getSizeReport, type SizeReport, type SizeBasis, type SizeRow } from "./sizeReport.ts";
export { listStockMovements, countLowStock, STOCK_HISTORY_PAGE, type StockMovement, type LowStockCount } from "./stock.ts";
