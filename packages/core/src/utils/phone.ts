// Bangladesh mobile numbers: 01[3-9] + 8 digits (11 digits).
// We store and compare the local form, e.g. "01712345678".

const BD_MOBILE = /^01[3-9]\d{8}$/;
const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";

/**
 * Normalise user input to "01XXXXXXXXX", or return null if it isn't a valid BD mobile.
 * Accepts +880 / 880 / 0088 prefixes, spaces, dashes, dots, brackets and Bangla digits.
 */
export function normalizeBdPhone(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;

  let digits = "";
  for (const ch of input.trim()) {
    const bangla = BANGLA_DIGITS.indexOf(ch);
    if (bangla !== -1) digits += String(bangla);
    else if (ch >= "0" && ch <= "9") digits += ch;
    else if (ch === "+" && digits === "") continue;
    else if (" -.()".includes(ch)) continue;
    else return null; // letters or other junk
  }

  if (digits.startsWith("0088")) digits = digits.slice(4);
  else if (digits.startsWith("880")) digits = digits.slice(3);

  // "+880 1712..." with the leading 0 dropped
  if (digits.length === 10 && digits.startsWith("1")) digits = "0" + digits;

  return BD_MOBILE.test(digits) ? digits : null;
}

export function isValidBdPhone(input: string | null | undefined): boolean {
  return normalizeBdPhone(input) !== null;
}

/** "01712345678" -> "017*****678", for staff without orders.view_contact. The order-placed page uses "•". */
export function maskPhone(phone: string, char = "*"): string {
  if (phone.length < 7) return char.repeat(phone.length);
  return phone.slice(0, 3) + char.repeat(phone.length - 6) + phone.slice(-3);
}
