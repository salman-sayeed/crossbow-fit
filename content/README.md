# Store content pages

Markdown files here are built into the store (apps/store/src/content.config.ts, lib/content.ts):

- `terms.md` → /policies (Terms & Conditions). Use `##` sections; the ones about
  shipping/delivery, returns/exchange and terms/conditions get the anchors
  `#shipping`, `#returns`, `#terms`. The `##` headings make the table of contents.
- `privacy.md` → /privacy
- `faq.md` → /faq. `## Section` headings group the questions; each `### Question`
  and the text under it becomes one accordion, and goes into FAQPage JSON-LD.

A leading `# Title` becomes the page title. Optional frontmatter: `title`, `description`.
A missing file shows "Coming soon". Rebuild and deploy the store after changing them.
