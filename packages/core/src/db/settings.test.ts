// Partial settings saves must not reset the fields they leave out (zod 4 fills
// defaults inside .partial(), which once wiped the home page side image).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { heroSettingsInput, settingsPatch } from "../schema/settings.ts";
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
  await updateSettings(db, heroSettingsInput.parse({ heroSide: SIDE, homeSections: { newArrivals: false, bestSelling: true } }), me);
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
    expect(s.homeSections).toEqual({ newArrivals: false, bestSelling: true });
  });

  it("saving the sections keeps the interval and the side image", async () => {
    await updateSettings(db, heroSettingsInput.parse({ homeSections: { newArrivals: true, bestSelling: false } }), me);
    const s = await getSettings(db);
    expect(s.heroInterval).toBe(8);
    expect(s.heroSide).toEqual(SIDE);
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
