// QR codes as inline SVG, made on the server (labels). qrcode-generator: small, no dependencies, no network.
import qrcode from "qrcode-generator";

/** One <path> of dark modules (crisp when printed at any size), 4-module quiet zone. */
export function qrSvg(text: string, label = text): string {
  const qr = qrcode(0, "M"); // 0 = smallest version that fits
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const q = 4;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + q} ${y + q}h1v1h-1z`;
  const size = n + q * 2;
  const esc = label.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR code ${esc}"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
