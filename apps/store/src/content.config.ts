// Markdown pages written by the team, in content/ at the repo root:
// terms.md → /policies, privacy.md → /privacy, faq.md → /faq.
// Rendered to HTML at build time by Astro (lib/content.ts adds anchors/accordions); a
// missing file shows "Coming soon" on its page.
import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const pages = defineCollection({
  loader: glob({ pattern: ["terms.md", "privacy.md", "faq.md"], base: "../../content" }),
  schema: z.object({ title: z.string().optional(), description: z.string().optional() }),
});

export const collections = { pages };
