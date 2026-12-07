// Partial settings saves must not reset the fields they leave out (zod 4 fills
// defaults inside .partial(), which once wiped the home page side image).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { heroSettingsInput, settingsPatch, settingsSchema } from "../schema/settings.ts";
import type { Database } from "./client.ts";
import { getSettings, updateSettings } from "./settings.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };
const SIDE = { imageKey: "hero/home/side.webp", link: "/men/all", alt: "Side" };

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  await updateSettings(db, heroSettingsInput.parse({ heroSide: SIDE, homeLayout: { avoidRepeats: false } }), me);
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

describe("updateSettings with a partial patch", () => {
  it("saving the interval keeps the side image and avoid-repeats", async () => {
    const patch = heroSettingsInput.parse({ heroInterval: 8 });
    expect(patch).toEqual({ heroInterval: 8 });
    await updateSettings(db, patch, me, "settings.homepage");
    const s = await getSettings(db);
    expect(s.heroInterval).toBe(8);
    expect(s.heroSide).toEqual(SIDE);
    expect(s.homeLayout).toEqual({ avoidRepeats: false });
  });

  it("saving avoid-repeats keeps the interval and the side image", async () => {
    await updateSettings(db, heroSettingsInput.parse({ homeLayout: { avoidRepeats: true } }), me);
    const s = await getSettings(db);
    expect(s.heroInterval).toBe(8);
    expect(s.heroSide).toEqual(SIDE);
    expect(s.homeLayout.avoidRepeats).toBe(true);
  });

  it("migration 0028 turns the saved homepage settings into home_sections rows", async () => {
    const sql = readFileSync(decodeURIComponent(new URL("../../migrations/0028_home_sections.sql", import.meta.url).pathname), "utf8");
    const inserts = sql.slice(sql.indexOf("WITH\n")).split(/;\s*\n/).map((x) => x.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean);
    const saved = await db.prepare("SELECT data FROM settings WHERE id = 1").first<{ data: string }>();
    const old = {
      ...JSON.parse(saved!.data),
      homeLayout: {
        avoidRepeats: true,
        sections: [
          { id: "featuredDrop", visible: true }, { id: "hero", visible: true }, { id: "onSale", visible: false },
          { id: "newArrivals", visible: true }, { id: "bestSelling", visible: true }, { id: "brandStory", visible: true },
        ],
      },
      homeProducts: { newArrivals: { title: "Just in", subtitle: "", maxItems: 4 }, onSale: { title: "Deals", subtitle: "x", maxItems: 10 } },
      featuredDrop: { desktopImageKey: "hero/home/d.webp", title: "EID", link: "/collections/eid", subtitle: "Line", endsAt: "2026-07-01T00:00:00.000Z" },
      brandStory: { title: "Story", line: "L", buttonText: "About" },
    };
    await db.prepare("UPDATE settings SET data = ? WHERE id = 1").bind(JSON.stringify(old)).run();
    // Run the inserts on an empty scratch copy of the table; the real one (with its triggers) is put back after.
    await db.prepare("ALTER TABLE home_sections RENAME TO home_sections_kept").run();
    await db.prepare("CREATE TABLE home_sections AS SELECT * FROM home_sections_kept WHERE 0").run();
    for (const q of inserts) await db.prepare(q).run();
    const { results } = await db.prepare("SELECT type, title, subtitle, config, visible, position, ends_at FROM home_sections ORDER BY position").all<Record<string, unknown>>();
    await db.prepare("DROP TABLE home_sections").run();
    await db.prepare("ALTER TABLE home_sections_kept RENAME TO home_sections").run();
    expect(results.map((r) => [r.type, r.position, r.visible])).toEqual([
      ["hero", 0, 1], ["banner_full", 1, 1], ["product_section", 3, 0], ["new_arrivals", 4, 1], ["best_selling", 5, 1], ["text_band", 6, 1], ["category_row", 8, 1],
    ]);
    const by = (t: string) => results.find((r) => r.type === t)!;
    expect(by("new_arrivals")).toMatchObject({ title: "Just in", subtitle: "" });
    expect(JSON.parse(by("new_arrivals").config as string)).toEqual({ desktopRows: 1, phoneRows: 2, viewAll: true });
    expect(JSON.parse(by("product_section").config as string)).toMatchObject({ source: "on_sale", sort: "discount", desktopRows: 2, phoneRows: 3 });
    expect(by("banner_full")).toMatchObject({ title: "EID", ends_at: "2026-07-01T00:00:00.000Z" });
    expect(JSON.parse(by("banner_full").config as string)).toMatchObject({ line: "Line", link: { type: "custom", target: "/collections/eid" } });
    expect(by("text_band")).toMatchObject({ title: "Story" });
    expect(JSON.parse(by("text_band").config as string)).toMatchObject({ line: "L", buttonText: "About", tone: "dark" });
    await db.prepare("UPDATE settings SET data = ? WHERE id = 1").bind(saved!.data).run();
  });

  it("a nested field left out keeps its value; an explicit empty image removes it", async () => {
    await updateSettings(db, heroSettingsInput.parse({ heroSide: { alt: "New alt" } }), me);
    expect((await getSettings(db)).heroSide).toEqual({ ...SIDE, alt: "New alt" });
    await updateSettings(db, heroSettingsInput.parse({ heroSide: { imageKey: "", link: "", alt: "" } }), me);
    expect((await getSettings(db)).heroSide.imageKey).toBe("");
  });

  it("settingsPatch adds no defaults and the merged document is still validated", async () => {
    expect(settingsPatch.parse({ storeOpen: true })).toEqual({ storeOpen: true });
    // An image without link/alt fails the full schema's rule.
    await expect(updateSettings(db, { heroSide: { imageKey: SIDE.imageKey } }, me)).rejects.toThrow();
  });
});
