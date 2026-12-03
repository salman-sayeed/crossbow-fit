// Links built from the contact numbers in settings (shown as typed, e.g. "+880 1895 681526").

const digits = (phone: string) => phone.replace(/\D/g, "");

/** "tel:+8801895681526". Empty string if there's no number. */
export function telHref(phone: string): string {
  const d = digits(phone);
  if (!d) return "";
  return `tel:${phone.trim().startsWith("+") ? "+" : ""}${d}`;
}

/** wa.me needs the full international number without "+": a local "017…" becomes "88017…". */
export function whatsappHref(phone: string): string {
  let d = digits(phone);
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = "88" + d;
  return `https://wa.me/${d}`;
}
