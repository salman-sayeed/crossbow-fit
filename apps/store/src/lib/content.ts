// content/*.md pages (src/content.config.ts): terms.md → /policies,
// privacy.md → /privacy, faq.md → /faq. Server-only.
//
// Astro renders the markdown to HTML at build time; this file makes a few
// changes to that HTML (no markdown plugins: Astro 7's default processor
// doesn't run them without an extra package):
// - A leading "# Title" is taken out and used as the page's <h1>.
// - terms: the "##" headings about shipping/delivery, returns/exchange/refunds and
//   terms/conditions get the ids #shipping, #returns, #terms, so old links
//   (/shipping-delivery → /policies#shipping, …) land on the right section.
// - faq: every "### Question" and what follows it (up to the next heading or ---)
//   becomes <details class="faq-item"><summary><h3>…</h3></summary><div class="faq-answer">…</div></details>,
//   grouped under the "## Section" headings; the same text feeds FAQPage JSON-LD.
//   A "**Question?**" paragraph (the answer on the next line) counts as a "### Question".
// - every "##" heading gets an id (slug) for the table of contents, and a leading
//   "3. " is dropped (the page draws its own big 01, 02… numbers).
// - "_Last updated: …_" as its own paragraph is taken out and shown as a pill.
// - terms: the sections in CALLOUTS are wrapped in <div class="doc-callout">.
import { getEntry } from "astro:content";

export type ContentPageId = "terms" | "privacy" | "faq";

export interface ContentPage {
  title?: string;
  description?: string;
  html: string;
  /** "4 December 2026", from a "_Last updated: …_" line. */
  updated?: string;
  /** "##" headings, for a table of contents. */
  toc: { id: string; text: string }[];
  faq: { id: string; question: string; answer: string; answerHtml: string }[];
}

/** terms.md sections (## or ### heading text) shown as callout boxes. */
const CALLOUTS: RegExp[] = [/check your parcel/i, /^refunds$/i, /^cancel/i];

const slugify = (t: string) =>
  t
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "section";

const ANCHORS = [
  { id: "shipping", re: /shipping|delivery/i },
  { id: "returns", re: /return|exchange|refund/i },
  { id: "terms", re: /terms|condition/i },
];

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };
/** Plain text of an HTML fragment (for titles and JSON-LD). */
export const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e]!)
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/\s+/g, " ")
    .trim();

/** Pure: the HTML changes above. Exported for tests. */
export function transformContentHtml(id: ContentPageId, input: string): Omit<ContentPage, "description"> {
  let html = input;
  let title: string | undefined;
  html = html.replace(/^\s*<h1\b[^>]*>([\s\S]*?)<\/h1>\s*/, (_, inner: string) => ((title = plain(inner)), ""));

  let updated: string | undefined;
  html = html.replace(/<p>\s*<em>\s*Last updated:?\s*([\s\S]*?)<\/em>\s*<\/p>\s*/i, (_, d: string) => ((updated = plain(d)), ""));

  const used = new Set<string>();
  const unique = (base: string) => {
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  const taken = new Set<string>();
  html = html.replace(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/g, (_, attrs: string, inner: string) => {
    const text = inner.replace(/^\s*\d+\.\s+/, "");
    const anchor = id === "terms" ? ANCHORS.find((x) => !taken.has(x.id) && x.re.test(plain(text))) : undefined;
    if (anchor) taken.add(anchor.id);
    const hid = unique(anchor?.id ?? slugify(plain(text)));
    return `<h2${attrs.replace(/\s*id="[^"]*"/, "")} id="${hid}">${text}</h2>`;
  });

  // Chunks that each start at a heading (h1–h3) or <hr>.
  const chunks = () => html.split(/(?=<h[1-3][\s>]|<hr\b)/);

  if (id === "terms") {
    html = chunks()
      .map((chunk) => {
        const m = /^(<h([23])\b[^>]*>([\s\S]*?)<\/h\2>)([\s\S]*)$/.exec(chunk);
        if (!m || !CALLOUTS.some((re) => re.test(plain(m[3]!)))) return chunk;
        return `${m[1]}\n<div class="doc-callout">${m[4]!.trim()}</div>\n`;
      })
      .join("");
  }

  const faq: ContentPage["faq"] = [];
  if (id === "faq") {
    // "**Question?**" + answer on the next line → "### Question?" + answer.
    html = html.replace(/<p>\s*<strong>([^<]*\?)<\/strong>\s*(?:<br\s*\/?>)?\s*([\s\S]*?)<\/p>/g, (_, q: string, a: string) =>
      a.trim() ? `<h3>${q}</h3>\n<p>${a.trim()}</p>` : `<h3>${q}</h3>`,
    );
    html = chunks()
      .map((chunk) => {
        const m = /^<h3\b[^>]*>([\s\S]*?)<\/h3>([\s\S]*)$/.exec(chunk);
        if (!m) return chunk;
        const [, q, body] = m as unknown as [string, string, string];
        const question = plain(q);
        const answer = plain(body);
        const qid = unique(`q-${slugify(question)}`);
        if (question && answer) faq.push({ id: qid, question, answer, answerHtml: body.trim() });
        return `<details class="faq-item" id="${qid}"><summary><h3>${q}</h3></summary><div class="faq-answer">${body.trim()}</div></details>\n`;
      })
      .join("");
  }

  const toc = [...html.matchAll(/<h2\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => ({ id: m[1]!, text: plain(m[2]!) }));
  return { title, updated, html, toc, faq };
}

const cache = new Map<ContentPageId, ContentPage | null>();

/** The page, or null when its markdown file isn't there yet. Built once per Worker instance. */
export async function loadContentPage(id: ContentPageId): Promise<ContentPage | null> {
  if (cache.has(id)) return cache.get(id)!;
  const entry = await getEntry("pages", id);
  const page = entry?.rendered
    ? (() => {
        const t = transformContentHtml(id, entry.rendered.html);
        return { ...t, title: entry.data.title ?? t.title, description: entry.data.description };
      })()
    : null;
  cache.set(id, page);
  return page;
}

/**
 * The first `n` FAQ questions with their answer as HTML (/contact "Quick answers").
 * Reads "### Question" items, or, when the file uses "**Question?**" paragraphs
 * followed by the answer, those.
 */
export function faqPreview(page: ContentPage | null, n: number): { question: string; answerHtml: string }[] {
  if (!page) return [];
  if (page.faq.length) return page.faq.slice(0, n).map((q) => ({ question: q.question, answerHtml: q.answerHtml }));
  const out: { question: string; answerHtml: string }[] = [];
  for (const m of page.html.matchAll(/<p>\s*<strong>([\s\S]*?)<\/strong>\s*(?:<br\s*\/?>)?([\s\S]*?)<\/p>/g)) {
    const question = plain(m[1]!);
    const answerHtml = m[2]!.trim();
    if (!question.endsWith("?") || !answerHtml) continue;
    out.push({ question, answerHtml: `<p>${answerHtml}</p>` });
    if (out.length === n) break;
  }
  return out;
}


/** JSON for a <script type="application/ld+json"> (no "</script>" can break out). */
export const ldJson = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");
