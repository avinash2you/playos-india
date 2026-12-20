import { describe, expect, it } from "vitest";
import { formatInrFromPaise } from "../utils/currency";

describe("formatInrFromPaise", () => {
  it("formats zero, sub-rupee, standard, and large Indian-grouped paise values", () => {
    expect(formatInrFromPaise(0)).toBe("₹0.00");
    expect(formatInrFromPaise(5)).toBe("₹0.05");
    expect(formatInrFromPaise(50)).toBe("₹0.50");
    expect(formatInrFromPaise(45000)).toBe("₹450.00");
    expect(formatInrFromPaise(120050)).toBe("₹1,200.50");
    expect(formatInrFromPaise(1250000)).toBe("₹12,500.00");
    expect(formatInrFromPaise(12345678)).toBe("₹1,23,456.78");
  });

  it("formats negative integer paise cleanly for ledger offsets", () => {
    expect(formatInrFromPaise(-45000)).toBe("-₹450.00");
    expect(formatInrFromPaise(-50)).toBe("-₹0.50");
  });

  it("rejects non-integer floating-point and unsafe values", () => {
    expect(() => formatInrFromPaise(450.5)).toThrow(RangeError);
    expect(() => formatInrFromPaise(Number.NaN)).toThrow(RangeError);
    expect(() => formatInrFromPaise(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
