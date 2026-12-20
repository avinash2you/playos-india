// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import { signSessionToken } from "@/lib/auth/session";

function prepareCoreSqlForPglite(rawSql: string): string {
  return rawSql
    .replace(/CREATE EXTENSION IF NOT EXISTS postgis;/gi, "-- postgis skipped in PGlite")
    .replace(/GEOMETRY\s*\([^)]+\)/gi, "TEXT")
    .replace(
      /CREATE INDEX IF NOT EXISTS venues_location_gist_idx[\s\S]*?;/gi,
      "-- GIST index skipped in PGlite",
    );
}

let testPg: PGlite;
let testDb: ReturnType<typeof drizzle<typeof schema>>;
let mockCookieToken: string | undefined;

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) =>
      name === "playos_session" && mockCookieToken
        ? { value: mockCookieToken }
        : undefined,
  }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock("@playos/db", async () => {
  const actual = await vi.importActual<typeof DbModule>("@playos/db");
  return {
    ...actual,
    getDb: () => testDb,
  };
});

import BookingPassPage from "../page";

describe("Booking Confirmation Pass Page /bookings/[id]", () => {
  let bookingId: string;
  let ownerUserId: string;
  let playerUserId: string;
  let unrelatedUserId: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET =
      "test-session-secret-minimum-32-characters-long-1234";

    testPg = new PGlite();
    const dbPkgDir = path.dirname(require.resolve("@playos/db/package.json"));
    const coreSql = readFileSync(
      path.join(dbPkgDir, "migrations/0001_core_tables.sql"),
      "utf8",
    );
    const ledgerSql = readFileSync(
      path.join(dbPkgDir, "migrations/0002_ledger_and_ops.sql"),
      "utf8",
    );
    await testPg.exec(prepareCoreSqlForPglite(coreSql));
    await testPg.exec(ledgerSql);
    testDb = drizzle(testPg, { schema });
  });

  afterAll(async () => {
    await testPg.close();
  });

  afterEach(() => {
    cleanup();
    mockCookieToken = undefined;
  });

  beforeEach(async () => {
    await testPg.exec(`
      TRUNCATE TABLE
        notification_logs,
        webhook_events,
        ledger_entries,
        venue_settlements,
        ledger_accounts,
        venue_regulars,
        bookings,
        pricing_rules,
        courts,
        venues,
        users,
        platform_configs,
        sports_catalog,
        serviceable_localities,
        cities
      CASCADE;
    `);

    const seeded = await schema.seedProdReference(testDb);
    const [owner] = await testDb
      .insert(schema.users)
      .values({
        phone: "+919000000111",
        fullName: "Venue Owner",
        role: "venue_owner",
      })
      .returning({ id: schema.users.id });
    const [player] = await testDb
      .insert(schema.users)
      .values({
        phone: "+919000000222",
        fullName: "Booked Player",
        role: "player",
      })
      .returning({ id: schema.users.id });
    const [stranger] = await testDb
      .insert(schema.users)
      .values({
        phone: "+919000000333",
        fullName: "Other User",
        role: "player",
      })
      .returning({ id: schema.users.id });

    ownerUserId = owner!.id;
    playerUserId = player!.id;
    unrelatedUserId = stranger!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId: ownerUserId,
        slug: "smash-arena-jubilee",
        name: "Smash Arena Jubilee",
        localityId: seeded.localityIds.gachibowli!,
        address: "Road No 36, Jubilee Hills",
        location: "SRID=4326;POINT(78.3489 17.4401)",
        isActive: true,
      })
      .returning({ id: schema.venues.id });

    const [court] = await testDb
      .insert(schema.courts)
      .values({
        venueId: venue!.id,
        sportId: seeded.sportIds.badminton!,
        name: "Center Court 1",
        surfaceType: "Maple Wood",
      })
      .returning({ id: schema.courts.id });

    const [booking] = await testDb
      .insert(schema.bookings)
      .values({
        bookingReference: "PLY-202612-PASS01",
        courtId: court!.id,
        userId: playerUserId,
        slotDate: "2026-12-28",
        startTime: "18:00",
        endTime: "19:00",
        basePricePaise: 70_000,
        platformFeePaise: 0,
        totalPricePaise: 70_000,
        status: "confirmed",
        bookingSource: "direct_link",
        checkInPin: "849201",
      })
      .returning({ id: schema.bookings.id });

    bookingId = booking!.id;
  });

  it("renders dynamic SVG QR code, 6-digit check-in PIN, confirmed badge, and DB paid amount for booking owner", async () => {
    mockCookieToken = await signSessionToken({
      userId: playerUserId,
      phone: "+919000000222",
      role: "player",
    });

    const ui = await BookingPassPage({ params: { id: bookingId } });
    render(ui);

    expect(screen.getByTestId("booking-reference")).toHaveTextContent(
      "PLY-202612-PASS01",
    );
    expect(screen.getByTestId("booking-paid-amount")).toHaveTextContent("₹700");
    expect(screen.getByTestId("checkin-pin")).toHaveTextContent("849201");
    expect(
      screen.getByRole("img", { name: /QR Entry Pass for PLY-202612-PASS01/i }),
    ).toBeInTheDocument();

    const badgeImg = screen.getByAltText("Verified Booking Badge");
    expect(badgeImg.getAttribute("src")).toContain("slot-confirmed-badge.webp");

    const waLink = screen.getByRole("link", {
      name: /Share Details on WhatsApp/i,
    });
    expect(waLink).toHaveAttribute(
      "href",
      expect.stringContaining("https://wa.me/?text="),
    );
  });

  it("blocks unrelated authenticated users with 403 Forbidden without exposing QR or PIN", async () => {
    mockCookieToken = await signSessionToken({
      userId: unrelatedUserId,
      phone: "+919000000333",
      role: "player",
    });

    const ui = await BookingPassPage({ params: { id: bookingId } });
    render(ui);

    expect(screen.getByTestId("booking-pass-forbidden")).toHaveTextContent(
      "403 Forbidden",
    );
    expect(screen.queryByTestId("checkin-pin")).not.toBeInTheDocument();
  });

  it("allows venue owner to inspect the booking pass", async () => {
    mockCookieToken = await signSessionToken({
      userId: ownerUserId,
      phone: "+919000000111",
      role: "venue_owner",
    });

    const ui = await BookingPassPage({ params: { id: bookingId } });
    render(ui);

    expect(screen.getByTestId("checkin-pin")).toHaveTextContent("849201");
  });
});
