// Product images will live in R2 (not built yet). Until then image keys are
// served as-is from /images/, and a width picks a pre-made size next to the
// file: "dev/tee.webp" at 400 -> /images/dev/tee-400.webp (pnpm seed:dev makes
// 400, 800 and 1200). One place to change when R2 arrives.

/** Widths every product image exists in (srcset). */
export const PRODUCT_IMAGE_WIDTHS = [400, 800, 1200] as const;

export function productImageUrl(key: string, width?: number): string {
  const path = key.replace(/^\/+/, "");
  if (!width) return `/images/${path}`;
  return `/images/${path.replace(/(\.[a-z0-9]+)?$/i, (ext) => `-${width}${ext}`)}`;
}

/** srcset for a product image in every width. */
export function productImageSrcset(key: string): string {
  return PRODUCT_IMAGE_WIDTHS.map((w) => `${productImageUrl(key, w)} ${w}w`).join(", ");
}
