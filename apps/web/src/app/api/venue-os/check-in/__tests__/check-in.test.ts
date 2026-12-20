import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth/session";
import { getCurrentIstDateString } from "@/lib/availability/slot-matrix";
import {
  encodeBookingQrToken,
  signBookingQrHmac,
} from "@/lib/notifications/qr-ticket";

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

vi.mock("@playos/db", async () => {
  const actual = await vi.importActual<typeof DbModule>("@playos/db");
  return {
    ...actual,
    getDb: () => testDb,
  };
});

import { POST } from "../route";

describe("POST /api/venue-os/check-in", () => {
  let ownerId: string;
  let playerId: string;
  let venueId: string;
  let court1Id: string;
  let court2Id: string;
  const todayIst = getCurrentIstDateString();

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
      .values({ phone: "+919000000101", role: "venue_owner" })
      .returning({ id: schema.users.id });
    const [player] = await testDb
      .insert(schema.users)
      .values({ phone: "+919876543210", role: "player" })
      .returning({ id: schema.users.id });
    ownerId = owner!.id;
    playerId = player!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId,
        slug: "checkin-arena",
        name: "Checkin Arena",
        localityId: seeded.localityIds.gachibowli!,
        address: "Plot 12, Gachibowli",
        location: "SRID=4326;POINT(78.34 17.44)",
        isActive: true,
      })
      .returning({ id: schema.venues.id });
    venueId = venue!.id;

    const insertedCourts = await testDb
      .insert(schema.courts)
      .values([
        {
          venueId,
          sportId: seeded.sportIds.badminton!,
          name: "Court 1",
          surfaceType: "Synthetic",
          isActive: true,
        },
        {
          venueId,
          sportId: seeded.sportIds.badminton!,
          name: "Court 2",
          surfaceType: "Maple",
          isActive: true,
        },
      ])
      .returning({ id: schema.courts.id, name: schema.courts.name });

    court1Id = insertedCourts.find((c) => c.name === "Court 1")!.id;
    court2Id = insertedCourts.find((c) => c.name === "Court 2")!.id;
  });

  async function seedConfirmedBooking(params: {
    courtId: string;
    startTime: string;
    pin: string;
  }) {
    const bookingId = crypto.randomUUID();
    const qrCodeSecret = signBookingQrHmac({
      bookingId,
      courtId: params.courtId,
      slotDate: todayIst,
      startTime: params.startTime,
    });
    await testDb.insert(schema.bookings).values({
      id: bookingId,
      bookingReference: `PLY-CHK-${params.pin}`,
      courtId: params.courtId,
      userId: playerId,
      slotDate: todayIst,
      startTime: params.startTime,
      endTime: "19:00",
      basePricePaise: 60_000,
      platformFeePaise: 0,
      totalPricePaise: 60_000,
      status: "confirmed",
      bookingSource: "direct_link",
      checkInPin: params.pin,
      qrCodeSecret,
    });
    return {
      bookingId,
      qrCodeSecret,
      qrToken: encodeBookingQrToken({
        bookingId,
        courtId: params.courtId,
        slotDate: todayIst,
        startTime: params.startTime,
      }),
    };
  }

  it("checks in with valid QR HMAC token, rejects duplicate check-in with 400", async () => {
    const booking = await seedConfirmedBooking({
      courtId: court1Id,
      startTime: "18:00",
      pin: "123456",
    });

    const token = await signSessionToken({
      userId: ownerId,
      phone: "+919000000101",
      role: "venue_owner",
    });

    const res1 = await POST(
      new Request("http://localhost/api/venue-os/check-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify({
          courtId: court1Id,
          qrSecret: booking.qrToken,
        }),
      }),
    );

    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      booking: { status: string; checkedInAt: string };
    };
    expect(body1.booking.status).toBe("checked_in");
    expect(body1.booking.checkedInAt).toBeTruthy();

    // Duplicate check-in must fail with 400
    const resDup = await POST(
      new Request("http://localhost/api/venue-os/check-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify({
          courtId: court1Id,
          pin: "123456",
        }),
      }),
    );
    expect(resDup.status).toBe(400);
  });

  it("checks in with valid 6-digit PIN and rejects tampered QR, wrong court, and unknown PIN", async () => {
    const booking = await seedConfirmedBooking({
      courtId: court1Id,
      startTime: "18:00",
      pin: "654321",
    });

    const staffToken = await signSessionToken({
      userId: ownerId,
      phone: "+919000000101",
      role: "venue_staff",
    });

    // Tampered QR -> 400
    const tamperedRes = await POST(
      new Request("http://localhost/api/venue-os/check-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${staffToken}`,
        },
        body: JSON.stringify({
          courtId: court1Id,
          qrSecret: `${booking.qrCodeSecret.slice(0, -4)}dead`,
        }),
      }),
    );
    expect(tamperedRes.status).toBe(400);

    // Wrong court -> 400
    const wrongCourtRes = await POST(
      new Request("http://localhost/api/venue-os/check-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${staffToken}`,
        },
        body: JSON.stringify({
          courtId: court2Id,
          qrSecret: booking.qrToken,
        }),
      }),
    );
    expect(wrongCourtRes.status).toBe(400);

    // Unknown PIN -> 404
    const notFoundRes = await POST(
      new Request("http://localhost/api/venue-os/check-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${staffToken}`,
        },
        body: JSON.stringify({
          courtId: court1Id,
          pin: "999999",
        }),
      }),
    );
    expect(notFoundRes.status).toBe(404);

    // Valid PIN on correct court -> 200
    const validPinRes = await POST(
      new Request("http://localhost/api/venue-os/check-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${staffToken}`,
        },
        body: JSON.stringify({
          courtId: court1Id,
          pin: "654321",
        }),
      }),
    );
    expect(validPinRes.status).toBe(200);
    const body = (await validPinRes.json()) as { booking: { status: string } };
    expect(body.booking.status).toBe("checked_in");
  });
});
