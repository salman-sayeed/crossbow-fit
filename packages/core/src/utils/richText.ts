// Rich text (product description, fabric & care, size chart note) is stored as
// HTML. sanitizeRichText() rebuilds it from an allowlist: the output contains
// only tags written by this file and escaped text, so nothing else can get
// through. It runs on every save (zod schemas) and again when the store reads
// it. No DOM needed: it runs on Workers and in Node.
//
// Allowed: p, br, strong, em, u, ul, ol, li, h3, a[href]. b → strong, i → em.
// Links: http, https, mailto, tel, or a path on our site ("/shop"). http(s)
// links always open in a new tab with rel="noopener noreferrer nofollow".

const BLOCK = new Set(["p", "ul", "ol", "li", "h3"]);
const INLINE = new Set(["strong", "em", "u", "a"]);
const RENAME: Record<string, string> = { b: "strong", i: "em" };
/** Dropped with everything inside them. */
const DROP_CONTENT = new Set([
  "script", "style", "iframe", "object", "embed", "template", "noscript", "textarea",
  "svg", "math", "title", "head", "select", "option", "frame", "frameset", "xmp", "noembed",
]);

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Decodes the entities a browser would (named basics + numeric). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);?/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, "&quot;");

/** A safe href, or null. Control characters and whitespace are removed first (browsers ignore them in "java\tscript:"). */
export function safeHref(raw: string): { href: string; external: boolean } | null {
  // eslint-disable-next-line no-control-regex
  const v = decodeEntities(raw).replace(/[\u0000- \u007f-\u009f]/g, "");
  if (!v || v.length > 2000) return null;
  if (v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\")) return { href: v, external: false };
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(v);
  if (!m) return null;
  const scheme = m[1]!.toLowerCase();
  if (scheme === "http" || scheme === "https") {
    try {
      const u = new URL(v);
      return u.hostname ? { href: u.href, external: true } : null;
    } catch {
      return null;
    }
  }
  if (scheme === "mailto" || scheme === "tel") return { href: v, external: false };
  return null;
}

function attrsOf(s: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const name = m[1]!.toLowerCase();
    if (!out.has(name)) out.set(name, m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

export function sanitizeRichText(input: string | null | undefined): string {
  if (!input) return "";
  const html = String(input);
  const out: string[] = [];
  /** Open tags; "a?" = a link whose href was refused: its text stays, no tag is written. */
  const stack: string[] = [];
  let dropping: string | null = null; // tag whose content is being dropped
  let dropDepth = 0;

  const base = (t: string) => (t === "a?" ? "a" : t);
  const inside = (tag: string) => stack.some((t) => base(t) === tag);
  const closeTo = (tag: string) => {
    let i = stack.length - 1;
    while (i >= 0 && base(stack[i]!) !== tag) i--;
    if (i < 0) return;
    while (stack.length > i) {
      const t = stack.pop()!;
      if (t !== "a?") out.push(`</${t}>`);
    }
  };
  const open = (tag: string, attrs = "") => {
    out.push(`<${tag}${attrs}>`);
    stack.push(tag);
  };
  const isList = (t: string | undefined) => t === "ul" || t === "ol";
  const selfClosing = (token: string) => /\/\s*>$/.test(token);

  const re =
    /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<[!?][^>]*>?|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|<\/?[a-zA-Z][^>]*$|[^<]+|</g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const token = m[0];
    const name = m[1]?.toLowerCase();
    const closing = token.startsWith("</");

    if (dropping) {
      if (name === dropping && !selfClosing(token)) dropDepth += closing ? -1 : 1;
      if (dropDepth <= 0) dropping = null;
      continue;
    }
    if (!name) {
      // Text, or a lone "<". Comments, doctypes, CDATA and unfinished tags are dropped.
      if (token[0] !== "<" || token === "<") out.push(escapeText(decodeEntities(token)));
      continue;
    }
    if (DROP_CONTENT.has(name)) {
      if (!closing && !selfClosing(token)) {
        dropping = name;
        dropDepth = 1;
      }
      continue;
    }
    const tag = RENAME[name] ?? name;

    if (tag === "br") {
      if (!closing) out.push("<br>");
      continue;
    }
    if (closing) {
      if (BLOCK.has(tag) || INLINE.has(tag)) closeTo(tag);
      continue;
    }
    if (BLOCK.has(tag)) {
      // A block never sits inside an inline tag, a paragraph or a heading.
      while (stack.length && (INLINE.has(base(stack.at(-1)!)) || stack.at(-1) === "p" || stack.at(-1) === "h3")) {
        closeTo(base(stack.at(-1)!));
      }
      if (tag === "li") {
        if (stack.at(-1) === "li") closeTo("li");
        if (!isList(stack.at(-1))) open("ul");
      } else if (isList(stack.at(-1))) {
        open("li"); // a list's children are list items
      }
      open(tag);
      continue;
    }
    if (tag === "a") {
      if (inside("a")) closeTo("a");
      const attrs = attrsOf(m[2] ?? "");
      const link = safeHref(attrs.get("href") ?? "");
      if (!link) {
        stack.push("a?");
        continue;
      }
      const blank = link.external || attrs.get("target") === "_blank";
      open("a", ` href="${escapeAttr(link.href)}"${blank ? ' target="_blank" rel="noopener noreferrer nofollow"' : ""}`);
      continue;
    }
    if (INLINE.has(tag)) {
      if (!inside(tag)) open(tag);
      continue;
    }
    // Any other tag (div, span, img, font, ...): removed, its text kept.
  }
  closeTo(stack[0] ? base(stack[0]) : "");

  // Drop empty tags and whitespace-only documents.
  let result = out.join("");
  for (let i = 0; i < 3; i++) result = result.replace(/<(strong|em|u|h3|li|p|ul|ol)>(?:\s|<br>)*<\/\1>/g, "");
  return /\S/.test(plainText(result)) ? result.trim() : "";
}

/** Text of rich HTML for meta descriptions, JSON-LD and character counts. Blocks become line breaks. */
export function plainText(html: string | null | undefined): string {
  if (!html) return "";
  return decodeEntities(
    String(html)
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>|<\/(p|li|h3|ul|ol)>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Looks like stored rich text (starts with a tag) rather than old plain text. */
export const isRichText = (v: string) => /^\s*</.test(v);

/** Old plain text → paragraphs: blank lines split paragraphs, single line breaks become <br>. */
export function plainToRichText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeText(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** What the store and the editor show: sanitized HTML, with old plain text turned into paragraphs first. */
export function richTextHtml(value: string | null | undefined): string {
  if (!value) return "";
  return sanitizeRichText(isRichText(value) ? value : plainToRichText(value));
}
