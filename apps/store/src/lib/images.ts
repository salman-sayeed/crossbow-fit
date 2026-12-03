// Product images will live in R2 (not built yet). Until then image keys are
// served as-is from /images/. One place to change when R2 arrives.

export function productImageUrl(key: string, _width?: number): string {
  return `/images/${key.replace(/^\/+/, "")}`;
}
