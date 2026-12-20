import { describe, expect, it } from "vitest";
import {
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  LEDGER_ACCOUNT_TYPES,
  LEDGER_ENTRY_TYPES,
  SETTLEMENT_STATUSES,
  USER_ROLES,
  apiErrorEnvelopeSchema,
  basisPointsSchema,
  citySlugSchema,
  coordinatesSchema,
  createErrorEnvelope,
  dayOfWeekSchema,
  indianPhoneSchema,
  istDateSchema,
  localitySlugSchema,
  nonNegativePaiseSchema,
  positivePaiseSchema,
  sixDigitCodeSchema,
  slotTimeSchema,
  sportSlugSchema,
  venueSlugSchema,
} from "../index";

describe("integer paise currency guards", () => {
  it("accepts valid integer paise values", () => {
    expect(nonNegativePaiseSchema.parse(0)).toBe(0);
    expect(nonNegativePaiseSchema.parse(45000)).toBe(45000);
    expect(positivePaiseSchema.parse(1)).toBe(1);
    expect(positivePaiseSchema.parse(120050)).toBe(120050);
  });

  it("rejects floating-point currency, negative amounts, and zero for positivePaiseSchema", () => {
    expect(() => nonNegativePaiseSchema.parse(450.5)).toThrow();
    expect(() => positivePaiseSchema.parse(450.5)).toThrow();
    expect(() => nonNegativePaiseSchema.parse(-100)).toThrow();
    expect(() => positivePaiseSchema.parse(0)).toThrow();
    expect(() => positivePaiseSchema.parse(-1)).toThrow();
    expect(() => nonNegativePaiseSchema.parse(Number.NaN)).toThrow();
    expect(() => nonNegativePaiseSchema.parse(Number.POSITIVE_INFINITY)).toThrow();
  });
});

describe("indianPhoneSchema", () => {
  it("accepts valid Indian E.164 mobile numbers", () => {
    expect(indianPhoneSchema.parse("+919876543210")).toBe("+919876543210");
    expect(indianPhoneSchema.parse("+916000000000")).toBe("+916000000000");
  });

  it("rejects malformed or non-Indian mobile numbers", () => {
    expect(() => indianPhoneSchema.parse("9876543210")).toThrow();
    expect(() => indianPhoneSchema.parse("+915876543210")).toThrow();
    expect(() => indianPhoneSchema.parse("+91987654321")).toThrow();
    expect(() => indianPhoneSchema.parse("+14155552671")).toThrow();
    expect(() => indianPhoneSchema.parse("+91987654321a")).toThrow();
  });
});

describe("IST date and slot time validators", () => {
  it("accepts valid YYYY-MM-DD dates and HH:mm times", () => {
    expect(istDateSchema.parse("2026-12-21")).toBe("2026-12-21");
    expect(istDateSchema.parse("2024-02-29")).toBe("2024-02-29");
    expect(slotTimeSchema.parse("06:00")).toBe("06:00");
    expect(slotTimeSchema.parse("23:30")).toBe("23:30");
  });

  it("rejects invalid calendar dates and out-of-range times", () => {
    expect(() => istDateSchema.parse("2026-02-30")).toThrow();
    expect(() => istDateSchema.parse("2025-02-29")).toThrow();
    expect(() => istDateSchema.parse("2026-13-01")).toThrow();
    expect(() => istDateSchema.parse("21-12-2026")).toThrow();
    expect(() => slotTimeSchema.parse("24:00")).toThrow();
    expect(() => slotTimeSchema.parse("6:00")).toThrow();
    expect(() => slotTimeSchema.parse("18:60")).toThrow();
  });
});

describe("dynamic slug and numeric bounds validators", () => {
  it("validates clean URL/catalog slugs without hardcoding cities, localities, or sports", () => {
    expect(citySlugSchema.parse("hyderabad")).toBe("hyderabad");
    expect(localitySlugSchema.parse("west-gachibowli")).toBe("west-gachibowli");
    expect(sportSlugSchema.parse("box_cricket")).toBe("box_cricket");
    expect(venueSlugSchema.parse("gachibowli-smash-arena")).toBe(
      "gachibowli-smash-arena",
    );

    expect(() => citySlugSchema.parse("Hyderabad")).toThrow();
    expect(() => localitySlugSchema.parse("bad slug!")).toThrow();
    expect(() => sportSlugSchema.parse("../etc")).toThrow();
    expect(() => venueSlugSchema.parse("-leading-dash")).toThrow();
  });

  it("validates dayOfWeek, basisPoints, 6-digit codes, and coordinates", () => {
    expect(dayOfWeekSchema.parse(0)).toBe(0);
    expect(dayOfWeekSchema.parse(6)).toBe(6);
    expect(() => dayOfWeekSchema.parse(7)).toThrow();

    expect(basisPointsSchema.parse(800)).toBe(800);
    expect(() => basisPointsSchema.parse(10001)).toThrow();

    expect(sixDigitCodeSchema.parse("048291")).toBe("048291");
    expect(() => sixDigitCodeSchema.parse("12345")).toThrow();

    expect(coordinatesSchema.parse({ lat: 17.4401, lng: 78.3489 })).toEqual({
      lat: 17.4401,
      lng: 78.3489,
    });
    expect(() => coordinatesSchema.parse({ lat: 95, lng: 78 })).toThrow();
  });
});

describe("system enums and error envelope serialization", () => {
  it("exposes locked system-level enums", () => {
    expect(USER_ROLES).toEqual(["player", "venue_owner", "venue_staff", "admin"]);
    expect(BOOKING_STATUSES).toEqual([
      "pending_payment",
      "confirmed",
      "checked_in",
      "cancelled",
      "expired",
    ]);
    expect(BOOKING_SOURCES).toEqual(["direct_link", "walk_in", "marketplace"]);
    expect(LEDGER_ACCOUNT_TYPES).toEqual([
      "gateway_receivable",
      "venue_payable",
      "platform_fee_revenue",
      "customer_refund_payable",
    ]);
    expect(LEDGER_ENTRY_TYPES).toEqual(["debit", "credit"]);
    expect(SETTLEMENT_STATUSES).toEqual(["processing", "settled", "failed"]);
  });

  it("serializes and validates standardized API error envelopes", () => {
    const envelope = createErrorEnvelope(
      "SLOT_ALREADY_LOCKED",
      "The selected court slot is currently held by another user.",
      {
        courtId: "e5b8d9a4-2394-4d82-8bc2-a65c27636e01",
        retryAfterSeconds: 180,
      },
    );

    const parsed = apiErrorEnvelopeSchema.parse(envelope);
    expect(parsed).toEqual(envelope);
    expect(createErrorEnvelope("NOT_FOUND", "Venue not found")).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Venue not found",
      },
    });
  });
});
