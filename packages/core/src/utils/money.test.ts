import { describe, expect, it } from "vitest";
import { calcCodAmount, calcDeliveryCharge, calcSubtotal, calcTotal, discountPercent, formatMoney } from "./money.ts";

const table = { insideDhaka: 70, outsideDhaka: 130 };

describe("calcSubtotal", () => {
  it("sums unitPrice × qty", () => {
    expect(calcSubtotal([{ unitPrice: 1200, qty: 2 }, { unitPrice: 450, qty: 1 }])).toBe(2850);
  });
  it("is 0 for no items", () => {
    expect(calcSubtotal([])).toBe(0);
  });
  it("rejects fractions, negatives and zero qty", () => {
    expect(() => calcSubtotal([{ unitPrice: 10.5, qty: 1 }])).toThrow(RangeError);
    expect(() => calcSubtotal([{ unitPrice: -1, qty: 1 }])).toThrow(RangeError);
    expect(() => calcSubtotal([{ unitPrice: 10, qty: 0 }])).toThrow(RangeError);
    expect(() => calcSubtotal([{ unitPrice: 10, qty: 1.5 }])).toThrow(RangeError);
  });
});

describe("calcDeliveryCharge", () => {
  it("picks the zone", () => {
    expect(calcDeliveryCharge("inside_dhaka", table)).toBe(70);
    expect(calcDeliveryCharge("outside_dhaka", table)).toBe(130);
  });
  it("rejects a bad table value", () => {
    expect(() => calcDeliveryCharge("inside_dhaka", { insideDhaka: -5, outsideDhaka: 0 })).toThrow(RangeError);
  });
});

describe("calcTotal", () => {
  it("adds delivery and subtracts discount", () => {
    expect(calcTotal({ subtotal: 2850, deliveryCharge: 70 })).toBe(2920);
    expect(calcTotal({ subtotal: 2850, deliveryCharge: 70, discount: 100 })).toBe(2820);
  });
  it("won't let a discount make it negative", () => {
    expect(() => calcTotal({ subtotal: 100, deliveryCharge: 0, discount: 101 })).toThrow(RangeError);
  });
});

describe("calcCodAmount", () => {
  it("is total − amountPaid", () => {
    expect(calcCodAmount(2920, 0)).toBe(2920);
    expect(calcCodAmount(2920, 500)).toBe(2420);
    expect(calcCodAmount(2920, 2920)).toBe(0);
  });
  it("rejects overpayment and bad numbers", () => {
    expect(() => calcCodAmount(100, 101)).toThrow(RangeError);
    expect(() => calcCodAmount(100, -1)).toThrow(RangeError);
    expect(() => calcCodAmount(100.5, 0)).toThrow(RangeError);
  });
});

describe("formatMoney", () => {
  it("formats whole taka without decimals and uses the currency code given", () => {
    const s = formatMoney(1250, "BDT");
    expect(s).toMatch(/1,250/);
    expect(s).not.toMatch(/\./);
    expect(formatMoney(1450, "BDT")).toBe("\u09F31,450"); // ৳1,450
  });
});

describe("discountPercent", () => {
  it("rounds the percent off and is 0 without a higher compare price", () => {
    expect(discountPercent(1450, 1990)).toBe(27);
    expect(discountPercent(690, 850)).toBe(19);
    expect(discountPercent(500, null)).toBe(0);
    expect(discountPercent(500, 500)).toBe(0);
  });
});
