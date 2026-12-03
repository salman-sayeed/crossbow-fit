// Readable random order numbers like "CBF-7K2Q".
// No 0/O, 1/I/L so they are easy to read out on the phone.

export const ORDER_NO_PREFIX = "CBF";
export const ORDER_NO_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const ORDER_NO_LENGTH = 4; // 31^4 ≈ 923k combinations; createOrder retries on a clash

const ORDER_NO_RE = new RegExp(`^${ORDER_NO_PREFIX}-[${ORDER_NO_ALPHABET}]{${ORDER_NO_LENGTH}}$`);

export function generateOrderNo(): string {
  const n = ORDER_NO_ALPHABET.length;
  // Rejection sampling so every character is equally likely.
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < ORDER_NO_LENGTH) {
    const bytes = crypto.getRandomValues(new Uint8Array(ORDER_NO_LENGTH * 2));
    for (const b of bytes) {
      if (b < limit) out += ORDER_NO_ALPHABET[b % n];
      if (out.length === ORDER_NO_LENGTH) break;
    }
  }
  return `${ORDER_NO_PREFIX}-${out}`;
}

/**
 * Tidy what a customer typed: trims, uppercases, adds the dash, and adds the
 * "CBF-" prefix when only the code was typed ("7k2q"). Returns null if invalid.
 */
export function normalizeOrderNo(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  let s = input.trim().toUpperCase().replace(/\s+/g, "");
  if (s.length === ORDER_NO_LENGTH) s = `${ORDER_NO_PREFIX}-${s}`;
  else if (!s.includes("-") && s.startsWith(ORDER_NO_PREFIX)) s = `${ORDER_NO_PREFIX}-${s.slice(ORDER_NO_PREFIX.length)}`;
  return ORDER_NO_RE.test(s) ? s : null;
}
