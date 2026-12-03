import { describe, expect, it } from "vitest";
import { ORDER_NO_ALPHABET, generateOrderNo, normalizeOrderNo } from "./orderNo.ts";

describe("generateOrderNo", () => {
  it("looks like CBF-XXXX using only the safe alphabet", () => {
    for (let i = 0; i < 2000; i++) {
      const no = generateOrderNo();
      expect(no).toMatch(/^CBF-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
    }
  });

  it("never uses confusing characters", () => {
    for (const ch of "01OIL") expect(ORDER_NO_ALPHABET).not.toContain(ch);
  });

  it("is random enough (few repeats in 2000)", () => {
    const seen = new Set(Array.from({ length: 2000 }, generateOrderNo));
    expect(seen.size).toBeGreaterThan(1990);
  });

  it("round-trips through normalizeOrderNo", () => {
    const no = generateOrderNo();
    expect(normalizeOrderNo(no)).toBe(no);
  });
});

describe("normalizeOrderNo", () => {
  it.each([
    ["CBF-7K2Q", "CBF-7K2Q"],
    ["cbf-7k2q", "CBF-7K2Q"],
    ["  CBF-7K2Q ", "CBF-7K2Q"],
    ["CBF7K2Q", "CBF-7K2Q"],
    ["cbf 7k2q", "CBF-7K2Q"],
    ["7K2Q", "CBF-7K2Q"],
    [" 7k2q ", "CBF-7K2Q"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeOrderNo(input)).toBe(expected);
  });

  it.each(["", "CBF-7K2", "CBF-7K2QX", "CBF-0K2Q", "CBF-IK2Q", "ABC-7K2Q", "7K2", "0K2Q", "-7K2Q"])("rejects %s", (input) => {
    expect(normalizeOrderNo(input)).toBeNull();
  });
});
