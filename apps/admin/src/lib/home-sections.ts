// Homepage builder (admin): API error texts, row icons and the one-line summary of a section.
import { HOME_SECTION_LABELS, MAX_HOME_SECTIONS, type HomeSectionType } from "@crossbow/core/homeSections";
import { NAV_PAGES, type NavPage, SECTION_LABELS } from "@crossbow/core/navigation";
import type { HomeSectionRecord } from "@crossbow/core/db/admin";
import type { HomeLink } from "@crossbow/core/schema";
import type { Section } from "@crossbow/core/constants";

export const HOME_SECTION_ERRORS = {
  not_found: [404, "Section not found. Reload the page."],
  too_many: [409, `At most ${MAX_HOME_SECTIONS} sections. Delete one first.`],
  builtin: [409, "Built-in sections can only be hidden."],
  type_changed: [409, "A section's type can't change."],
  list_changed: [409, "The sections changed in another tab. Reload the page."],
} as const;

export const HOME_SECTION_ICON: Record<HomeSectionType, string> = {
  hero: "image",
  category_row: "grid",
  new_arrivals: "tag",
  best_selling: "chart",
  product_section: "package",
  banner_full: "monitor",
  banner_split: "layers",
  text_band: "heading",
};

interface Lookups {
  categories: Map<number, string>;
  collections: Map<number, string>;
}

const rowsText = (c: { desktopRows: number; phoneRows: number }) => `${c.desktopRows} rows / ${c.phoneRows} rows`.replace(/\b1 rows/g, "1 row");

export function linkText(l: HomeLink | null, look: Lookups): string {
  if (!l) return "No button";
  switch (l.type) {
    case "section": return SECTION_LABELS[l.target as Section] ?? l.target;
    case "category": return `Category: ${look.categories.get(Number(l.target)) ?? "(deleted)"}`;
    case "collection": return `Collection: ${look.collections.get(Number(l.target)) ?? "(deleted)"}`;
    case "page": return NAV_PAGES[l.target as NavPage]?.label ?? l.target;
    case "custom": return l.target;
  }
}

/** "Collection: EID 27 · 2 rows / 3 rows" */
export function homeSectionSummary(s: HomeSectionRecord, look: Lookups): string {
  if (!s.config) return "Settings need fixing: open and save again";
  switch (s.type) {
    case "hero": return "Slides and side image";
    case "category_row": return s.config.carousel ? "Carousel · categories marked “On home”" : "Grid · categories marked “On home”";
    case "new_arrivals": return `Newest products · ${rowsText(s.config)}`;
    case "best_selling": return `Best sellers, then hot, then newest · ${rowsText(s.config)}`;
    case "product_section": {
      const c = s.config;
      const src =
        c.source === "collection" ? `Collection: ${look.collections.get(c.collectionId ?? 0) ?? "(deleted)"}`
        : c.source === "on_sale" ? "On sale"
        : `Filter: ${[c.filterSection && SECTION_LABELS[c.filterSection], c.filterCategoryId && (look.categories.get(c.filterCategoryId) ?? "(deleted category)")].filter(Boolean).join(" · ")}`;
      return `${src} · ${rowsText(c)}`;
    }
    case "banner_full": return `Banner → ${linkText(s.config.link, look)}`;
    case "banner_split": return `Two panels: ${s.config.panels.map((p) => p.title).join(" / ")}`;
    case "text_band": return `${s.config.tone === "dark" ? "Dark" : "Light"} band → ${linkText(s.config.link, look)}`;
  }
}

export const sectionName = (s: Pick<HomeSectionRecord, "type" | "title">) => s.title || HOME_SECTION_LABELS[s.type];
