import { describe, expect, it } from "vitest";
import { DISTRICT_OPTIONS, DISTRICTS, deliveryZoneFor } from "./districts.ts";

describe("districts", () => {
  it("has all 64, unique and sorted A–Z, with Dhaka pinned first in the options", () => {
    expect(DISTRICTS).toHaveLength(64);
    expect(new Set(DISTRICTS).size).toBe(64);
    expect([...DISTRICTS]).toEqual([...DISTRICTS].sort((a, b) => a.localeCompare(b, "en")));
    expect(DISTRICT_OPTIONS[0]).toBe("Dhaka");
    expect(DISTRICT_OPTIONS).toHaveLength(65);
  });

  it("picks the zone on the server's terms", () => {
    expect(deliveryZoneFor("Dhaka", "inside_dhaka")).toBe("inside_dhaka");
    expect(deliveryZoneFor("Dhaka", "dhaka_suburb")).toBe("dhaka_suburb");
    expect(deliveryZoneFor("Dhaka", "outside_dhaka")).toBeNull();
    expect(deliveryZoneFor("Dhaka")).toBeNull();
    expect(deliveryZoneFor("Gazipur", "inside_dhaka")).toBe("dhaka_suburb");
    expect(deliveryZoneFor("Narayanganj")).toBe("dhaka_suburb");
    expect(deliveryZoneFor("Cox's Bazar", "inside_dhaka")).toBe("outside_dhaka");
  });
});
