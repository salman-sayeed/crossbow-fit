import { describe, expect, it } from "vitest";
import { isValidBdPhone, maskPhone, normalizeBdPhone } from "./phone.ts";

describe("normalizeBdPhone", () => {
  it.each([
    ["01712345678", "01712345678"],
    ["+8801712345678", "01712345678"],
    ["8801712345678", "01712345678"],
    ["008801712345678", "01712345678"],
    ["+880 1712-345678", "01712345678"],
    ["017 1234 5678", "01712345678"],
    ["(017) 12-345-678", "01712345678"],
    ["  01912345678  ", "01912345678"],
    ["+8801312345678", "01312345678"],
    ["1712345678", "01712345678"], // leading 0 dropped
    ["০১৭১২৩৪৫৬৭৮", "01712345678"], // Bangla digits
  ])("%s -> %s", (input, expected) => {
    expect(normalizeBdPhone(input)).toBe(expected);
  });

  it.each([
    "",
    "0171234567", // 10 digits
    "017123456789", // 12 digits
    "01212345678", // 012 is not a mobile prefix
    "01112345678",
    "02123456789",
    "+9101712345678",
    "0171234567a",
    "01712+345678",
    "abc",
  ])("rejects %s", (input) => {
    expect(normalizeBdPhone(input)).toBeNull();
    expect(isValidBdPhone(input)).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(normalizeBdPhone(undefined)).toBeNull();
    expect(normalizeBdPhone(null)).toBeNull();
  });
});

describe("maskPhone", () => {
  it("keeps first and last 3 digits", () => {
    expect(maskPhone("01712345678")).toBe("017*****678");
  });
});
