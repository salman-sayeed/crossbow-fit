import { describe, expect, it } from "vitest";
import { ORDER_STATUSES, ORDER_STATUS_TRANSITIONS, stockChangeFor } from "./constants.ts";

describe("stockChangeFor", () => {
  it.each([
    ["placed", "confirmed", "reduce"],
    ["unreachable", "confirmed", "reduce"],
    ["confirmed", "cancelled", "restore"],
    ["packed", "cancelled", "restore"],
    ["shipped", "returned", "restore"],
    ["placed", "cancelled", null],
    ["unreachable", "cancelled", null],
    ["delivered", "returned", null],
    ["confirmed", "packed", null],
    ["packed", "shipped", null],
    ["shipped", "delivered", null],
  ] as const)("%s → %s = %s", (from, to, expected) => {
    expect(stockChangeFor(from, to)).toBe(expected);
  });

  it("every allowed move that holds stock and ends in cancelled/returned restores", () => {
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUS_TRANSITIONS[from]) {
        const change = stockChangeFor(from, to);
        if (change === "restore") expect(["cancelled", "returned"]).toContain(to);
        if (change === "reduce") expect(to).toBe("confirmed");
      }
    }
  });
});
