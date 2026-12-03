// Image badges shared by ProductCard and the product page gallery:
// discount top-left, one status top-right (SOLD OUT beats HOT beats NEW).
import { discountPercent } from "@crossbow/core/utils/money";

export type ProductStatusBadge = "sold-out" | "hot" | "new" | null;

export function productBadges(p: {
  price: number;
  compareAtPrice: number | null;
  soldOut: boolean;
  isHot: boolean;
  isNew: boolean;
}): { off: number; status: ProductStatusBadge } {
  return {
    // A sold-out product shows no discount: there's nothing to buy.
    off: p.soldOut ? 0 : discountPercent(p.price, p.compareAtPrice),
    status: p.soldOut ? "sold-out" : p.isHot ? "hot" : p.isNew ? "new" : null,
  };
}
