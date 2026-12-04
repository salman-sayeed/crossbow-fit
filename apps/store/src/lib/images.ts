// Image URLs. Uploaded images live in R2 and are served at /media/<key> (pages/media/[...key].ts):
// key "products/12/<uuid>.webp" at 800 → /media/products/12/<uuid>-800.webp (admin uploads 400, 800, 1200).
// Dev seed images ("dev/…") are static files under /images/ with the same -<width> naming.

import { MEDIA_WIDTHS } from "@crossbow/core/media";

/** Widths every product image exists in (srcset). */
export const PRODUCT_IMAGE_WIDTHS = MEDIA_WIDTHS;

export function productImageUrl(key: string, width?: number): string {
  const path = key.replace(/^\/+/, "");
  if (path.startsWith("dev/")) {
    if (!width) return `/images/${path}`;
    return `/images/${path.replace(/(\.[a-z0-9]+)?$/i, (ext) => `-${width}${ext}`)}`;
  }
  // R2 has only the sized files; no width = the largest.
  return `/media/${path.replace(/\.webp$/, `-${width ?? 1200}.webp`)}`;
}

/** srcset for a product image in every width. */
export function productImageSrcset(key: string): string {
  return PRODUCT_IMAGE_WIDTHS.map((w) => `${productImageUrl(key, w)} ${w}w`).join(", ");
}
