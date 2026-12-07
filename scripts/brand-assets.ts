// One-time: make web-sized logo files from the brand PNGs.
//
//   node scripts/brand-assets.ts
//
// Reads  assets/brand/badge.png (3000×3000, transparent background).
// Writes into apps/store/public/brand/:
//   badge-square-{48,96,240,480}.webp, badge-square-96.png  trimmed badge on a square
//                                                 canvas (header). New names, not badge-*: the old
//                                                 non-square files may still be cached in browsers.
//   badge-light-{120,240}.webp, badge-light-240.png  black recoloured to footer-text,
//                                                 red kept, for the dark footer
//   og-image.png                                  1200×630, badge on white
//   crossbow-icon-{180,512}.png                   red crossbow, transparent
// and into apps/store/public/ (browsers look for these at the root):
//   apple-touch-icon.png (180), icon-512.png      crossbow on white
//   favicon.svg, favicon-32.png                   "CF" monogram, Montserrat 700
// and into apps/admin/public/:
//   favicon.svg, favicon-32.png                   white "CF" on #141414 + red dot
//   apple-touch-icon.png (180), icon-{192,512}.png  white crossbow on #141414 + red dot
//
// sharp and opentype.js are root dev dependencies. They run here in Node only,
// never in the Workers apps. Re-run after the source PNG changes.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import opentype from "opentype.js";
import sharp from "sharp";
import { ROOT } from "./lib/d1.ts";

const PUBLIC = join(ROOT, "apps/store/public");
const BRAND = join(PUBLIC, "brand");
const SOURCE = join(ROOT, "assets/brand/badge.png"); // kept out of public/ so it isn't deployed
const MONTSERRAT_700 = join(
  ROOT,
  "apps/store/node_modules/@fontsource/montserrat/files/montserrat-latin-700-normal.woff",
);

// Design tokens (CLAUDE.md → Design).
const BG = "#FFFFFF";
const INK = "#1A1A1A";
const ACCENT = { r: 0xd0, g: 0x00, b: 0x2f };

const FOOTER_TEXT = { r: 0xed, g: 0xed, b: 0xed };

const bg = { r: 0xff, g: 0xff, b: 0xff, alpha: 1 };
const clear = { r: 0, g: 0, b: 0, alpha: 0 };
const out: string[] = [];

function note(path: string) {
  out.push(path.replace(ROOT + "/", ""));
}

// 1. Trim transparent margins.
const trimmed = await sharp(SOURCE).trim({ background: clear, threshold: 1 }).png().toBuffer();
const tmeta = await sharp(trimmed).metadata();

// 2. Badge in web sizes, on a SQUARE transparent canvas (the badge itself is
// 2053×1945): the header shows it in a square box, so width = height and the
// browser never has to stretch it. Centred, nothing cropped.
const square = await (async () => {
  const w = tmeta.width!, h = tmeta.height!, side = Math.max(w, h);
  const top = Math.floor((side - h) / 2), left = Math.floor((side - w) / 2);
  return sharp(trimmed)
    .extend({ top, bottom: side - h - top, left, right: side - w - left, background: clear })
    .png()
    .toBuffer();
})();
for (const w of [48, 96, 240, 480]) {
  const file = join(BRAND, `badge-square-${w}.webp`);
  await sharp(square).resize({ width: w, height: w }).webp({ quality: 85, alphaQuality: 90, effort: 6 }).toFile(file);
  note(file);
}
{
  const file = join(BRAND, "badge-square-96.png");
  await sharp(square).resize({ width: 96, height: 96 }).png({ compressionLevel: 9, palette: true }).toFile(file);
  note(file);
}

// 3. Light badge for the dark footer. The source is only black and red on a
// transparent background (the white details are holes), so: every pixel becomes
// footer-text, except red ones, which keep their colour. Anti-aliased edges
// between red and black are blended by how red they are. Alpha is untouched.
{
  const { data, info } = await sharp(trimmed).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const t = Math.max(0, Math.min(1, (r - g) / (ACCENT.r - ACCENT.g)));
    if (t >= 0.98) continue; // red: keep exactly
    data[i] = Math.round(FOOTER_TEXT.r + (r - FOOTER_TEXT.r) * t);
    data[i + 1] = Math.round(FOOTER_TEXT.g + (g - FOOTER_TEXT.g) * t);
    data[i + 2] = Math.round(FOOTER_TEXT.b + (b - FOOTER_TEXT.b) * t);
  }
  const light = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  for (const w of [120, 240]) {
    const file = join(BRAND, `badge-light-${w}.webp`);
    await sharp(light).resize({ width: w }).webp({ quality: 85, alphaQuality: 90, effort: 6 }).toFile(file);
    note(file);
  }
  const file = join(BRAND, "badge-light-240.png");
  await sharp(light).resize({ width: 240 }).png({ compressionLevel: 9, palette: true }).toFile(file);
  note(file);
}

// 4. Open Graph image: badge centred on white.
{
  const h = 540; // leaves 45px top and bottom
  const badge = await sharp(trimmed).resize({ height: h }).png().toBuffer();
  const file = join(BRAND, "og-image.png");
  await sharp({ create: { width: 1200, height: 630, channels: 4, background: bg } })
    .composite([{ input: badge, gravity: "centre" }])
    .flatten({ background: bg })
    .png({ compressionLevel: 9 })
    .toFile(file);
  note(file);
}

// 5. Crossbow: the red shape left of the rider. Only search the area around it
// so the red "ESTABLISHED 2026" text (bottom right) is never picked up.
const crossbow = await (async () => {
  const { data, info } = await sharp(SOURCE).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const area = { x0: 600, y0: 1050, x1: 1350, y1: 1650 }; // in 3000px source coordinates
  const cw = area.x1 - area.x0;
  const ch = area.y1 - area.y0;
  const outBuf = Buffer.alloc(cw * ch * 4);
  let minX = cw, minY = ch, maxX = -1, maxY = -1;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = ((area.y0 + y) * W + area.x0 + x) * 4;
      const r = data[i]!, g = data[i + 1]!, a = data[i + 3]!;
      // How red a pixel is: pure accent = 1, black/white/grey = 0. Edge pixels
      // blended with black or white land in between and become soft alpha.
      const redness = Math.max(0, Math.min(1, (r - g) / (ACCENT.r - ACCENT.g)));
      const alpha = Math.round(redness * a);
      const o = (y * cw + x) * 4;
      outBuf[o] = ACCENT.r;
      outBuf[o + 1] = ACCENT.g;
      outBuf[o + 2] = ACCENT.b;
      outBuf[o + 3] = alpha;
    }
  }
  // The rider's (black) hand cuts the stock in two, which would leave the butt
  // end floating on its own. Keep only the biggest connected red shape.
  const label = new Int32Array(cw * ch); // 0 = not visited
  let best = 0, bestSize = 0, next = 0;
  const stack: number[] = [];
  for (let p = 0; p < cw * ch; p++) {
    if (label[p] || outBuf[p * 4 + 3] === 0) continue;
    const id = ++next;
    let size = 0;
    label[p] = id;
    stack.push(p);
    while (stack.length) {
      const q = stack.pop()!;
      size++;
      const qx = q % cw, qy = (q - qx) / cw;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = qx + dx, ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
          const n = ny * cw + nx;
          if (!label[n] && outBuf[n * 4 + 3]! > 0) {
            label[n] = id;
            stack.push(n);
          }
        }
      }
    }
    if (size > bestSize) {
      best = id;
      bestSize = size;
    }
  }
  for (let p = 0; p < cw * ch; p++) {
    if (label[p] !== best) {
      outBuf[p * 4 + 3] = 0;
      continue;
    }
    if (outBuf[p * 4 + 3]! > 32) {
      const x = p % cw, y = (p - x) / cw;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) throw new Error("No red pixels found in the crossbow area. Did badge.png change?");
  const pad = 4;
  const left = Math.max(0, minX - pad), top = Math.max(0, minY - pad);
  const width = Math.min(cw - left, maxX - minX + 1 + 2 * pad);
  const height = Math.min(ch - top, maxY - minY + 1 + 2 * pad);
  return sharp(outBuf, { raw: { width: cw, height: ch, channels: 4 } })
    .extract({ left, top, width, height })
    .png()
    .toBuffer();
})();

/** Crossbow centred in a square canvas, `inner` = share of the side it may use. */
async function crossbowSquare(size: number, background: { r: number; g: number; b: number; alpha: number }, inner: number) {
  const fit = Math.round(size * inner);
  const icon = await sharp(crossbow)
    .resize({ width: fit, height: fit, fit: "inside", kernel: "lanczos3" })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: icon, gravity: "centre" }])
    .png({ compressionLevel: 9 });
}

for (const s of [180, 512]) {
  const file = join(BRAND, `crossbow-icon-${s}.png`);
  await (await crossbowSquare(s, clear, 0.94)).toFile(file);
  note(file);
}

// 6. Favicons.
// apple-touch-icon / icon-512: crossbow on white. iOS rounds the corners, and
// Android may mask icons into a circle, so keep ~20% safe margin.
{
  const file = join(PUBLIC, "apple-touch-icon.png");
  await (await crossbowSquare(180, bg, 0.78)).flatten({ background: bg }).toFile(file);
  note(file);
}
{
  const file = join(PUBLIC, "icon-512.png");
  await (await crossbowSquare(512, bg, 0.78)).flatten({ background: bg }).toFile(file);
  note(file);
}

// "CF" monogram. The letters are converted to SVG paths so the favicon doesn't
// depend on Montserrat being available where it's shown.
/** "CF" in Montserrat 700 as SVG path data, centred in a size×size box (optionally shifted). */
function cfPath(size: number, fontSize: number, dx = 0, dy = 0): string {
  const woff = readFileSync(MONTSERRAT_700);
  const font = opentype.parse(woff.buffer.slice(woff.byteOffset, woff.byteOffset + woff.byteLength));
  const text = "CF";
  const tracking = 0.04 * fontSize; // a little air between the letters
  const glyphs = font.stringToGlyphs(text);
  const scale = fontSize / font.unitsPerEm;
  const advance = glyphs.reduce((sum, g) => sum + (g.advanceWidth ?? 0) * scale, 0) + tracking * (glyphs.length - 1);
  // Centre on the cap height, not the em box, so the letters sit in the middle.
  const capHeight = (font.tables.os2?.sCapHeight ?? font.unitsPerEm * 0.7) * scale;
  let x = (size - advance) / 2 + dx;
  const baseline = (size + capHeight) / 2 + dy;
  let d = "";
  for (const g of glyphs) {
    d += g.getPath(x, baseline, fontSize).toPathData(2);
    x += (g.advanceWidth ?? 0) * scale + tracking;
  }
  return d;
}

{
  const size = 32;
  const d = cfPath(size, 17);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" rx="2" fill="${BG}"/>` +
    `<path fill="${INK}" d="${d}"/></svg>\n`;
  const svgFile = join(PUBLIC, "favicon.svg");
  writeFileSync(svgFile, svg);
  note(svgFile);

  const pngFile = join(PUBLIC, "favicon-32.png");
  await sharp(Buffer.from(svg), { density: 72 * 4 }).resize(32, 32).png({ compressionLevel: 9 }).toFile(pngFile);
  note(pngFile);
}

// 7. Admin icons (apps/admin/public/): white crossbow on footer-bg #141414, rounded,
// with a small red dot top right, so admin tabs never look like the store's.
{
  const ADMIN_PUBLIC = join(ROOT, "apps/admin/public");
  const DARK = { r: 0x14, g: 0x14, b: 0x14, alpha: 1 };
  const white = await sharp(crossbow).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < white.data.length; i += 4) white.data[i] = white.data[i + 1] = white.data[i + 2] = 255;
  const whiteBow = await sharp(white.data, { raw: { width: white.info.width, height: white.info.height, channels: 4 } }).png().toBuffer();

  /** size px, corner radius, crossbow share of the side, dot diameter. */
  async function adminIcon(size: number, radius: number, inner: number, dot: number) {
    const fit = Math.round(size * inner);
    const bow = await sharp(whiteBow).resize({ width: fit, height: fit, fit: "inside", kernel: "lanczos3" }).png().toBuffer();
    const frame = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
        `<rect width="${size}" height="${size}" rx="${radius}" fill="#141414"/></svg>`,
    );
    const m = Math.round(size * 0.08);
    const red = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
        `<circle cx="${size - m - dot / 2}" cy="${m + dot / 2}" r="${dot / 2}" fill="#D0002F"/></svg>`,
    );
    return sharp({ create: { width: size, height: size, channels: 4, background: clear } })
      .composite([{ input: frame }, { input: bow, gravity: "centre" }, { input: red }])
      .png({ compressionLevel: 9 })
      .toBuffer();
  }

  // At 32px the crossbow is a few grey lines, so the small favicon is a white "CF"
  // monogram (vector) with the red dot; the crossbow is kept for the big icons.
  const cf =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
    `<rect width="32" height="32" rx="6" fill="#141414"/>` +
    `<path fill="#FFFFFF" d="${cfPath(32, 14, -1.5, 1.5)}"/>` +
    `<circle cx="26" cy="6" r="3.5" fill="#D0002F"/></svg>\n`;
  const fSvg = join(ADMIN_PUBLIC, "favicon.svg");
  writeFileSync(fSvg, cf);
  note(fSvg);
  const f32 = join(ADMIN_PUBLIC, "favicon-32.png");
  await sharp(Buffer.from(cf), { density: 72 * 4 }).resize(32, 32).png({ compressionLevel: 9 }).toFile(f32);
  note(f32);
  // apple-touch-icon: full square (iOS rounds it), more margin.
  const touch = await sharp(await adminIcon(180, 0, 0.62, 24)).flatten({ background: DARK }).png({ compressionLevel: 9 }).toBuffer();
  const fTouch = join(ADMIN_PUBLIC, "apple-touch-icon.png");
  writeFileSync(fTouch, touch);
  note(fTouch);
  for (const s of [192, 512]) {
    const file = join(ADMIN_PUBLIC, `icon-${s}.png`);
    writeFileSync(file, await sharp(await adminIcon(s, 0, 0.62, Math.round(s / 7.5))).flatten({ background: DARK }).png({ compressionLevel: 9 }).toBuffer());
    note(file);
  }
  // Maskable (Android crops to a circle/squircle): everything inside the 80% safe circle,
  // so a smaller crossbow and the red dot pulled in towards the centre.
  {
    const s = 512;
    const bow = await sharp(whiteBow).resize({ width: Math.round(s * 0.46), height: Math.round(s * 0.46), fit: "inside", kernel: "lanczos3" }).png().toBuffer();
    const dot = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}"><rect width="${s}" height="${s}" fill="#141414"/>` +
        `<circle cx="${s * 0.75}" cy="${s * 0.25}" r="${s * 0.045}" fill="#D0002F"/></svg>`,
    );
    const file = join(ADMIN_PUBLIC, "icon-maskable-512.png");
    writeFileSync(file, await sharp(dot).composite([{ input: bow, gravity: "centre" }]).flatten({ background: DARK }).png({ compressionLevel: 9 }).toBuffer());
    note(file);
  }
}

console.log(`Trimmed badge: ${tmeta.width}×${tmeta.height}px`);
for (const f of out) console.log("  " + f);
