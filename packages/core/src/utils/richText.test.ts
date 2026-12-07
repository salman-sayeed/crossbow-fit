import { describe, expect, it } from "vitest";
import { plainText, plainToRichText, richTextHtml, safeHref, sanitizeRichText } from "./richText.ts";

describe("sanitizeRichText", () => {
  it("keeps the allowed tags", () => {
    const html = "<h3>Fit</h3><p>Soft <strong>cotton</strong>, <em>relaxed</em> <u>fit</u>.<br>Line two</p><ul><li>One</li></ul><ol><li>Two</li></ol>";
    expect(sanitizeRichText(html)).toBe(html);
  });

  it("renames b and i, strips classes, styles and other attributes", () => {
    expect(sanitizeRichText('<p class="x" style="color:red" id="y"><b>Bold</b> <i data-a="1">it</i></p>')).toBe(
      "<p><strong>Bold</strong> <em>it</em></p>",
    );
  });

  it("removes script, style and iframe tags with their content", () => {
    expect(sanitizeRichText('<p>Hi</p><script>alert(1)</script><style>p{}</style><iframe src="x">y</iframe><p>there</p>')).toBe(
      "<p>Hi</p><p>there</p>",
    );
    expect(sanitizeRichText("<SCRIPT>alert(1)</SCRIPT >ok")).toBe("ok");
    expect(sanitizeRichText("<p>a<script>alert(1)")).toBe("<p>a</p>");
  });

  it("drops images and on* attributes", () => {
    expect(sanitizeRichText('<p onclick="alert(1)">Hi<img src=x onerror=alert(1)></p>')).toBe("<p>Hi</p>");
    expect(sanitizeRichText('<strong onmouseover="x()">a</strong>')).toBe("<strong>a</strong>");
  });

  it("refuses javascript: and other unsafe links but keeps the text", () => {
    expect(sanitizeRichText('<p><a href="javascript:alert(1)">click</a></p>')).toBe("<p>click</p>");
    expect(sanitizeRichText('<p><a href="java\tscript:alert(1)">x</a></p>')).toBe("<p>x</p>");
    expect(sanitizeRichText('<p><a href="&#106;avascript:alert(1)">x</a></p>')).toBe("<p>x</p>");
    expect(sanitizeRichText('<p><a href="data:text/html,hi">x</a> <a href="//evil.com">y</a></p>')).toBe("<p>x y</p>");
    expect(sanitizeRichText('<a href="vbscript:x">v</a>')).toBe("v");
  });

  it("makes external links safe and keeps mailto, tel and site paths", () => {
    expect(sanitizeRichText('<a href="https://example.com/a?b=1&amp;c=2" target="_self" onclick="x">site</a>')).toBe(
      '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer nofollow">site</a>',
    );
    expect(sanitizeRichText('<a href="mailto:hi@example.com">m</a> <a href="tel:+8801700000000">t</a>')).toBe(
      '<a href="mailto:hi@example.com">m</a> <a href="tel:+8801700000000">t</a>',
    );
    expect(sanitizeRichText('<a href="/policies#returns">r</a>')).toBe('<a href="/policies#returns">r</a>');
    expect(sanitizeRichText('<a href="/shop" target="_blank">s</a>')).toBe(
      '<a href="/shop" target="_blank" rel="noopener noreferrer nofollow">s</a>',
    );
  });

  it("escapes text and attribute values", () => {
    expect(sanitizeRichText("<p>1 < 2 & 3 > 2</p>")).toBe("<p>1 &lt; 2 &amp; 3 &gt; 2</p>");
    expect(sanitizeRichText('<a href="https://x.com/?q=&quot;><script>">x</a>')).toBe(
      '<a href="https://x.com/?q=%22%3E%3Cscript%3E" target="_blank" rel="noopener noreferrer nofollow">x</a>',
    );
  });

  it("cleans nested junk and unbalanced tags", () => {
    expect(sanitizeRichText("<div><span><font>Text</font></span></div>")).toBe("Text");
    expect(sanitizeRichText("<p><strong>open")).toBe("<p><strong>open</strong></p>");
    expect(sanitizeRichText("</p></strong>text")).toBe("text");
    expect(sanitizeRichText("<strong><p>x</p></strong>")).toBe("<p>x</p>");
    expect(sanitizeRichText("<li>loose</li>")).toBe("<ul><li>loose</li></ul>");
    expect(sanitizeRichText("<ul><p>a</p></ul>")).toBe("<ul><li><p>a</p></li></ul>");
    expect(sanitizeRichText("<svg><script>alert(1)</script><a href='https://x.com'>x</a></svg>ok")).toBe("ok");
    expect(sanitizeRichText("<!-- <script>alert(1)</script> --><p>ok</p>")).toBe("<p>ok</p>");
    expect(sanitizeRichText('<p>a<img src="x" alt="<b>" onerror="alert(1)">b</p>')).toBe("<p>ab</p>");
    expect(sanitizeRichText("<<script>script>alert(1)<</script>/script>")).toBe("&lt;/script&gt;");
  });

  it("returns an empty string for empty documents", () => {
    expect(sanitizeRichText("<p></p>")).toBe("");
    expect(sanitizeRichText("<p> <br> </p><ul><li></li></ul>")).toBe("");
    expect(sanitizeRichText(null)).toBe("");
  });
});

describe("safeHref", () => {
  it("allows only http, https, mailto, tel and site paths", () => {
    expect(safeHref("https://a.com")?.external).toBe(true);
    expect(safeHref("tel:123")?.external).toBe(false);
    expect(safeHref("ftp://a.com")).toBeNull();
    expect(safeHref("JAVASCRIPT:alert(1)")).toBeNull();
    expect(safeHref("shop")).toBeNull();
  });
});

describe("plain text", () => {
  it("strips tags for meta descriptions", () => {
    expect(plainText("<h3>Fit</h3><p>Soft &amp; light</p><ul><li>One</li><li>Two</li></ul>")).toBe("Fit\nSoft & light\nOne\nTwo");
  });

  it("turns old plain text into paragraphs", () => {
    expect(plainToRichText("Line one\nLine two\n\nNew <para> & more")).toBe(
      "<p>Line one<br>Line two</p><p>New &lt;para&gt; &amp; more</p>",
    );
    expect(richTextHtml("Old text")).toBe("<p>Old text</p>");
    expect(richTextHtml("<p>New</p><script>x</script>")).toBe("<p>New</p>");
  });
});

describe("save schemas sanitize rich text", async () => {
  const { productInput } = await import("../schema/product.ts");
  const { sizeChartInput } = await import("../schema/sizeChart.ts");
  const base = { slug: "tee", name: "Tee", audience: "men", categoryId: 1, price: 500, variants: [{ sku: "TEE-M", size: "M", stock: 1 }] };

  it("cleans description and fabric care on every save", () => {
    const p = productInput.parse({ ...base, description: '<p onclick="x()">Hi<script>alert(1)</script></p>', fabricCare: "Cotton\nWash cold" });
    expect(p.description).toBe("<p>Hi</p>");
    expect(p.fabricCare).toBe("<p>Cotton<br>Wash cold</p>");
  });

  it("counts visible characters, not tags", () => {
    expect(productInput.safeParse({ ...base, description: `<p><strong>${"a".repeat(5_000)}</strong></p>` }).success).toBe(true);
    expect(productInput.safeParse({ ...base, description: "a".repeat(5_001) }).success).toBe(false);
  });

  it("cleans the size chart note and keeps an empty one null", () => {
    expect(sizeChartInput.parse({ name: "Tee", note: '<a href="javascript:x">Flat</a>' }).note).toBe("Flat");
    expect(sizeChartInput.safeParse({ name: "Tee", note: "<p><br></p>" }).success).toBe(false); // nothing left: needs a table, image or note
  });
});
