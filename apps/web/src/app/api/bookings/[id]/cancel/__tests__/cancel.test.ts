import { eq } from "drizzle-orm";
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
import { recordConfirmedBookingLedger } from "@playos/payments";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth/session";
import { createDrizzleLedgerRepository } from "@/lib/payments/drizzle-ledger-repo";
import { InMemorySlotLockRedis } from "@/lib/redis/client";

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

describe("POST /api/bookings/[id]/cancel (100% Full Refund & Offset Ledger)", () => {
  let ownerId: string;
  let playerId: string;
  let strangerId: string;
  let venueId: string;
  let courtId: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET =
      "test-session-secret-minimum-32-characters-long-1234";
    process.env.PAYMENT_PROVIDER = "mock";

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
    (
      globalThis as { __playosRedisClient?: InMemorySlotLockRedis }
    ).__playosRedisClient = new InMemorySlotLockRedis();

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
    const [stranger] = await testDb
      .insert(schema.users)
      .values({ phone: "+919876599999", role: "player" })
      .returning({ id: schema.users.id });

    ownerId = owner!.id;
    playerId = player!.id;
    strangerId = stranger!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId,
        slug: "refund-arena",
        name: "Refund Arena",
        localityId: seeded.localityIds.gachibowli!,
        address: "Plot 44, Gachibowli",
        location: "SRID=4326;POINT(78.34 17.44)",
        isActive: true,
      })
      .returning({ id: schema.venues.id });
    venueId = venue!.id;

    const [court] = await testDb
      .insert(schema.courts)
      .values({
        venueId,
        sportId: seeded.sportIds.badminton!,
        name: "Court 1",
        surfaceType: "Synthetic Mat",
        isActive: true,
      })
      .returning({ id: schema.courts.id });
    courtId = court!.id;
  });

  async function seedPaidMarketplaceBooking(options: {
    slotDate: string;
    startTime: string;
  }) {
    const bookingId = crypto.randomUUID();
    const basePricePaise = 100_000;
    const platformFeePaise = 8_000;
    const totalPricePaise = 108_000;

    await testDb.insert(schema.bookings).values({
      id: bookingId,
      bookingReference: `PLY-REF-${bookingId.slice(0, 6).toUpperCase()}`,
      courtId,
      userId: playerId,
      slotDate: options.slotDate,
      startTime: options.startTime,
      endTime: "19:00",
      basePricePaise,
      platformFeePaise,
      totalPricePaise,
      status: "confirmed",
      bookingSource: "marketplace",
      razorpayOrderId: `order_${bookingId.slice(0, 8)}`,
      razorpayPaymentId: `pay_${bookingId.slice(0, 8)}`,
      checkInPin: "112233",
    });

    await recordConfirmedBookingLedger({
      repo: createDrizzleLedgerRepository(testDb),
      bookingId,
      venueId,
      userId: playerId,
      bookingSource: "marketplace",
      totalPricePaise,
      platformFeePaise,
      idempotencyPrefix: `pay:${bookingId}`,
    });

    return { bookingId, basePricePaise, platformFeePaise, totalPricePaise };
  }

  it("refunds 100% of totalPricePaise including platform fee, balances offset ledger, and allows slot re-booking", async () => {
    const { bookingId, totalPricePaise, platformFeePaise } =
      await seedPaidMarketplaceBooking({
        slotDate: "2099-12-31",
        startTime: "18:00",
      });

    const token = await signSessionToken({
      userId: playerId,
      phone: "+919876543210",
      role: "player",
    });

    const res = await POST(
      new Request(`http://localhost/api/bookings/${bookingId}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify({ reason: "Plans changed" }),
      }),
      { params: { id: bookingId } },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      amountRefundedPaise: number;
      platformFeeRefundedPaise: number;
      retainedFeePaise: number;
      refundId: string;
    };

    expect(body.status).toBe("cancelled");
    expect(body.amountRefundedPaise).toBe(totalPricePaise);
    expect(body.platformFeeRefundedPaise).toBe(platformFeePaise);
    expect(body.retainedFeePaise).toBe(0);
    expect(body.refundId).toMatch(/^rfnd_mock_/);

    // Check balanced offset ledger entries (`SUM(debit) === SUM(credit)`)
    const entries = await testDb
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.bookingId, bookingId));

    // 3 booking entries + 3 refund offset entries = 6 entries
    expect(entries).toHaveLength(6);
    const debitSum = entries
      .filter((e) => e.entryType === "debit")
      .reduce((acc, e) => acc + e.amountPaise, 0);
    const creditSum = entries
      .filter((e) => e.entryType === "credit")
      .reduce((acc, e) => acc + e.amountPaise, 0);
    expect(debitSum).toBe(creditSum);
    expect(
      entries.some((e) => e.idempotencyKey.startsWith(`refund_${bookingId}`)),
    ).toBe(true);

    // Cancelled slot must be immediately re-bookable under `unique_active_court_slot`
    await expect(
      testDb.insert(schema.bookings).values({
        bookingReference: "PLY-REBOOK-01",
        courtId,
        userId: strangerId,
        slotDate: "2099-12-31",
        startTime: "18:00",
        endTime: "19:00",
        basePricePaise: 100_000,
        platformFeePaise: 0,
        totalPricePaise: 100_000,
        status: "confirmed",
        bookingSource: "direct_link",
      }),
    ).resolves.toBeDefined();
  });

  it("rejects player cancellation past DB cutoff window with 400 CANCELLATION_WINDOW_CLOSED, while venue owner emergency cancel succeeds", async () => {
    const pastSlot = await seedPaidMarketplaceBooking({
      slotDate: "2020-01-01",
      startTime: "18:00",
    });

    const playerToken = await signSessionToken({
      userId: playerId,
      phone: "+919876543210",
      role: "player",
    });

    const playerRes = await POST(
      new Request(`http://localhost/api/bookings/${pastSlot.bookingId}/cancel`, {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${playerToken}` },
      }),
      { params: { id: pastSlot.bookingId } },
    );

    expect(playerRes.status).toBe(400);
    const playerErr = (await playerRes.json()) as { error: { code: string } };
    expect(playerErr.error.code).toBe("CANCELLATION_WINDOW_CLOSED");

    // Unrelated user gets 403
    const strangerToken = await signSessionToken({
      userId: strangerId,
      phone: "+919876599999",
      role: "player",
    });
    const strangerRes = await POST(
      new Request(`http://localhost/api/bookings/${pastSlot.bookingId}/cancel`, {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${strangerToken}` },
      }),
      { params: { id: pastSlot.bookingId } },
    );
    expect(strangerRes.status).toBe(403);

    // Venue owner emergency cancellation succeeds anytime!
    const ownerToken = await signSessionToken({
      userId: ownerId,
      phone: "+919000000101",
      role: "venue_owner",
    });
    const ownerRes = await POST(
      new Request(`http://localhost/api/bookings/${pastSlot.bookingId}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
        },
        body: JSON.stringify({ reason: "Court flood maintenance" }),
      }),
      { params: { id: pastSlot.bookingId } },
    );

    expect(ownerRes.status).toBe(200);
    const ownerBody = (await ownerRes.json()) as {
      status: string;
      emergencyOverride: boolean;
      amountRefundedPaise: number;
    };
    expect(ownerBody.status).toBe("cancelled");
    expect(ownerBody.emergencyOverride).toBe(true);
    expect(ownerBody.amountRefundedPaise).toBe(pastSlot.totalPricePaise);
  });
});
