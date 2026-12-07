// Image keys in R2 (binding MEDIA). One upload = three WebP files:
//   <scope>/<owner>/<uuid>-400.webp, -800.webp, -1200.webp
// The stored "key" (products.images[].key, hero image keys, …) is the base name
// <scope>/<owner>/<uuid>.webp; the width is added when building a URL.
// Keys never change and files are never overwritten, so they can be cached forever.

export const MEDIA_WIDTHS = [400, 800, 1200] as const;
export type MediaWidth = (typeof MEDIA_WIDTHS)[number];

export const MEDIA_SCOPES = ["products", "hero", "categories", "size-charts", "collections"] as const;
export type MediaScope = (typeof MEDIA_SCOPES)[number];

/** Largest upload the browser accepts before resizing (bytes). */
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
/** Largest single resized file the server accepts (bytes). */
export const MAX_RESIZED_BYTES = 2 * 1024 * 1024;

/** A file the store serves at /media/<key>: one of the sized files. */
export const MEDIA_FILE_RE = /^(products|hero|categories|size-charts|collections)\/[a-z0-9-]+\/[a-f0-9-]{36}-(400|800|1200)\.webp$/;
/** A base key as stored in the database. */
export const MEDIA_KEY_RE = /^(products|hero|categories|size-charts|collections)\/[a-z0-9-]+\/[a-f0-9-]{36}\.webp$/;

export const isMediaKey = (key: string) => MEDIA_KEY_RE.test(key);

/** "products/12/<uuid>.webp" + 800 → "products/12/<uuid>-800.webp" */
export function mediaFileKey(key: string, width: MediaWidth): string {
  return key.replace(/\.webp$/, `-${width}.webp`);
}
