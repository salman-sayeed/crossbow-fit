// Home page builder rows (migration 0028) against a real local D1.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_HOME_SECTIONS, homeItemsNeeded, homeRowsSummary } from "../homeSections.ts";
import { homeSectionInput } from "../schema/index.ts";
import type { Database } from "./client.ts";
import { createHomeSection, deleteHomeSection, listHomeSections, reorderHomeSections, setHomeSectionVisible, updateHomeSection } from "./homeSections.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };

const band = (title: string) => homeSectionInput.parse({ type: "text_band", title, config: { line: "Hi", buttonText: "Go", link: { type: "page", target: "about" } } });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
}, 60_000);
afterAll(() => t?.dispose());

describe("home_sections", () => {
  it("migration creates the default sections, hero first", async () => {
    const list = await listHomeSections(db);
    expect(list.map((s) => s.type)).toEqual(["hero", "category_row", "new_arrivals", "best_selling", "product_section", "text_band"]);
    expect(list.filter((s) => s.isBuiltin).map((s) => s.type)).toEqual(["hero", "category_row", "new_arrivals", "best_selling"]);
    expect(list.find((s) => s.type === "new_arrivals")?.config).toEqual({ desktopRows: 2, phoneRows: 3, viewAll: true });
    expect(list.find((s) => s.type === "product_section")?.config).toMatchObject({ source: "on_sale", sort: "discount" });
    expect(list.find((s) => s.type === "text_band")?.config).toMatchObject({ tone: "dark", link: { type: "page", target: "about" } });
  });

  it("validates config per type", () => {
    expect(homeSectionInput.safeParse({ type: "product_section", title: "X", config: { source: "collection" } }).success).toBe(false);
    expect(homeSectionInput.safeParse({ type: "product_section", title: "X", config: { source: "filter", filterSection: "men", sort: "featured" } }).success).toBe(false);
    expect(homeSectionInput.safeParse({ type: "banner_full", title: "X", config: { desktopImageKey: "dev/a.webp", link: { type: "custom", target: "//evil" } } }).success).toBe(false);
    expect(homeSectionInput.safeParse({ type: "banner_split", config: { panels: [] } }).success).toBe(false);
    expect(homeSectionInput.safeParse({ type: "new_arrivals", title: "X", config: { desktopRows: 4 } }).success).toBe(false);
    const ok = homeSectionInput.parse({ type: "product_section", title: "EID", config: { source: "collection", collectionId: 3, filterSection: "men", sort: "featured" } });
    expect(ok.config).toMatchObject({ collectionId: 3, filterSection: null, desktopRows: 2, phoneRows: 3 });
  });

  it("creates, reorders (hero stays first), hides and deletes", async () => {
    const r = await createHomeSection(db, band("Band A"), me);
    expect(r.ok).toBe(true);
    const id = r.ok ? r.section.id : 0;
    const others = (await listHomeSections(db)).filter((s) => s.type !== "hero").map((s) => s.id);
    const reversed = [...others].reverse();
    expect(await reorderHomeSections(db, reversed, me)).toEqual({ ok: true });
    const list = await listHomeSections(db);
    expect(list[0]!.type).toBe("hero");
    expect(list.slice(1).map((s) => s.id)).toEqual(reversed);
    expect(await reorderHomeSections(db, reversed.slice(1), me)).toEqual({ ok: false, error: "list_changed" });

    await setHomeSectionVisible(db, id, false, me);
    expect((await listHomeSections(db)).find((s) => s.id === id)?.visible).toBe(false);

    const updated = await updateHomeSection(db, id, band("Band B"), me);
    expect(updated.ok && updated.section.title).toBe("Band B");
    const wrongType = await updateHomeSection(db, id, homeSectionInput.parse({ type: "hero" }), me);
    expect(wrongType).toEqual({ ok: false, error: "type_changed" });

    expect(await deleteHomeSection(db, id, me)).toEqual({ ok: true });
    const hero = (await listHomeSections(db))[0]!;
    expect(await deleteHomeSection(db, hero.id, me)).toEqual({ ok: false, error: "builtin" });
    await expect(db.prepare("DELETE FROM home_sections WHERE id = ?").bind(hero.id).run()).rejects.toThrow();
    await expect(db.prepare("UPDATE home_sections SET position = 3 WHERE id = ?").bind(hero.id).run()).rejects.toThrow();
  });

  it("refuses built-ins and more than 12 sections", async () => {
    expect(await createHomeSection(db, homeSectionInput.parse({ type: "category_row", title: "X", config: {} }), me)).toEqual({ ok: false, error: "builtin" });
    const n = (await listHomeSections(db)).length;
    for (let i = n; i < MAX_HOME_SECTIONS; i++) expect((await createHomeSection(db, band(`B${i}`), me)).ok).toBe(true);
    expect(await createHomeSection(db, band("one too many"), me)).toEqual({ ok: false, error: "too_many" });
    await expect(
      db.prepare("INSERT INTO home_sections (type, config, position, is_builtin, created_at, updated_at) VALUES ('text_band', '{}', 99, 0, 'x', 'x')").run(),
    ).rejects.toThrow(/home_sections_max/);
  });

  it("rows helpers", () => {
    expect(homeItemsNeeded({ desktopRows: 2, phoneRows: 3 })).toBe(10);
    expect(homeItemsNeeded({ desktopRows: 1, phoneRows: 4 })).toBe(8);
    expect(homeRowsSummary({ desktopRows: 2, phoneRows: 3 })).toBe("Desktop: 2 rows ≈ 10 products · Phone: 3 rows = 6 products");
  });
});
