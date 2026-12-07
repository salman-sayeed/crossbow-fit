// Partial settings saves must not reset the fields they leave out (zod 4 fills
// defaults inside .partial(), which once wiped the home page side image).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { HOME_SECTION_IDS } from "../constants.ts";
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
  it("saving the interval keeps the side image and the sections", async () => {
    const patch = heroSettingsInput.parse({ heroInterval: 8 });
    expect(patch).toEqual({ heroInterval: 8 });
    await updateSettings(db, patch, me, "settings.homepage");
    const s = await getSettings(db);
    expect(s.heroInterval).toBe(8);
    expect(s.heroSide).toEqual(SIDE);
    expect(s.homeLayout.avoidRepeats).toBe(false);
    expect(s.homeLayout.sections.map((x) => x.id)).toEqual(HOME_SECTION_IDS);
  });

  it("saving the sections keeps the interval and the side image", async () => {
    await updateSettings(db, heroSettingsInput.parse({ homeLayout: { sections: [{ id: "onSale", visible: false }] } }), me);
    const s = await getSettings(db);
    expect(s.heroInterval).toBe(8);
    expect(s.heroSide).toEqual(SIDE);
    expect(s.homeLayout.avoidRepeats).toBe(false);
  });

  it("home section list: saved order kept, unknown ids dropped, missing ones added at the end (shown)", async () => {
    const s = await getSettings(db);
    expect(s.homeLayout.sections[0]).toEqual({ id: "onSale", visible: false });
    expect(s.homeLayout.sections.map((x) => x.id)).toEqual(["onSale", ...HOME_SECTION_IDS.filter((id) => id !== "onSale")]);
    const parsed = settingsSchema.parse({ homeLayout: { sections: [{ id: "bogus", visible: true }, { id: "hero", visible: false }, { id: "hero", visible: true }] } });
    expect(parsed.homeLayout.sections).toHaveLength(HOME_SECTION_IDS.length);
    expect(parsed.homeLayout.sections[0]).toEqual({ id: "hero", visible: false });
    expect(parsed.homeLayout.avoidRepeats).toBe(true);
  });

  it("product sections: 4–10 items; featured drop needs title + link once it has an image, end after start", () => {
    expect(heroSettingsInput.safeParse({ homeProducts: { onSale: { maxItems: 3 } } }).success).toBe(false);
    expect(heroSettingsInput.safeParse({ homeProducts: { onSale: { maxItems: 11 } } }).success).toBe(false);
    expect(settingsSchema.safeParse({ featuredDrop: { desktopImageKey: "hero/home/d.webp" } }).success).toBe(false);
    expect(settingsSchema.safeParse({ featuredDrop: { desktopImageKey: "hero/home/d.webp", title: "Drop", link: "/shop" } }).success).toBe(true);
    expect(
      settingsSchema.safeParse({ featuredDrop: { startsAt: "2026-02-01T00:00:00Z", endsAt: "2026-01-01T00:00:00Z" } }).success,
    ).toBe(false);
  });

  it("migration 0025 carries the old homeSections show/hide over to homeLayout", async () => {
    const sql = readFileSync(decodeURIComponent(new URL("../../migrations/0025_home_sections.sql", import.meta.url).pathname), "utf8");
    const update = sql.slice(sql.indexOf("UPDATE settings"), sql.indexOf(";", sql.indexOf("UPDATE settings")) + 1);
    const saved = await db.prepare("SELECT data FROM settings WHERE id = 1").first<{ data: string }>();
    const old = { ...JSON.parse(saved!.data), homeSections: { newArrivals: false, bestSelling: true } };
    delete old.homeLayout;
    await db.prepare("UPDATE settings SET data = ? WHERE id = 1").bind(JSON.stringify(old)).run();
    await db.prepare(update).run();
    const s = await getSettings(db);
    expect(s.homeLayout.sections.find((x) => x.id === "newArrivals")).toEqual({ id: "newArrivals", visible: false });
    expect(s.homeLayout.sections.find((x) => x.id === "bestSelling")).toEqual({ id: "bestSelling", visible: true });
    expect(s.heroSide.link).toBe(SIDE.link); // the rest of the document is untouched
    const raw = await db.prepare("SELECT json_type(data, '$.homeSections') AS t FROM settings WHERE id = 1").first<{ t: string | null }>();
    expect(raw!.t).toBeNull();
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
