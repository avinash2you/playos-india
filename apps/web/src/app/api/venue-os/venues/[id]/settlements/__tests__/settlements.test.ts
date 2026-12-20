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
import {
  MockPaymentProvider,
  recordConfirmedBookingLedger,
  recordFullBookingRefundLedger,
} from "@playos/payments";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth/session";
import { createDrizzleLedgerRepository } from "@/lib/payments/drizzle-ledger-repo";
import { runT1SettlementBatch } from "@/lib/settlements/t1-payout";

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

import { GET } from "../route";

describe("GET /api/venue-os/venues/[id]/settlements", () => {
  let ownerId: string;
  let staffId: string;
  let playerId: string;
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
    const [staff] = await testDb
      .insert(schema.users)
      .values({ phone: "+919000000102", role: "venue_staff" })
      .returning({ id: schema.users.id });
    const [player] = await testDb
      .insert(schema.users)
      .values({ phone: "+919876543210", role: "player" })
      .returning({ id: schema.users.id });

    ownerId = owner!.id;
    staffId = staff!.id;
    playerId = player!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId,
        slug: "finance-arena",
        name: "Finance Arena",
        localityId: seeded.localityIds.gachibowli!,
        address: "Plot 10, Gachibowli",
        location: "SRID=4326;POINT(78.34 17.44)",
        upiId: "finance@icici",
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

  it("returns exact ledgerBalancePaise, summary KPIs, and cursor-paginated settlement history for venue owner", async () => {
    const repo = createDrizzleLedgerRepository(testDb);

    // 1) Confirmed direct booking (₹500, 0 fee) on 2026-12-28
    const b1 = crypto.randomUUID();
    await testDb.insert(schema.bookings).values({
      id: b1,
      bookingReference: "PLY-FIN-001",
      courtId,
      userId: playerId,
      slotDate: "2026-12-28",
      startTime: "17:00",
      endTime: "18:00",
      basePricePaise: 50_000,
      platformFeePaise: 0,
      totalPricePaise: 50_000,
      status: "confirmed",
      bookingSource: "direct_link",
    });
    await recordConfirmedBookingLedger({
      repo,
      bookingId: b1,
      venueId,
      userId: playerId,
      bookingSource: "direct_link",
      totalPricePaise: 50_000,
      platformFeePaise: 0,
      idempotencyPrefix: `pay:${b1}`,
    });

    // Settle batch 1 (2026-12-29) -> ₹500 settled
    await runT1SettlementBatch(testDb, {
      settlementDate: "2026-12-29",
      paymentProvider: new MockPaymentProvider(),
    });

    // 2) Confirmed marketplace booking (₹1000 + ₹80 fee) on 2026-12-29
    const b2 = crypto.randomUUID();
    await testDb.insert(schema.bookings).values({
      id: b2,
      bookingReference: "PLY-FIN-002",
      courtId,
      userId: playerId,
      slotDate: "2026-12-29",
      startTime: "18:00",
      endTime: "19:00",
      basePricePaise: 100_000,
      platformFeePaise: 8_000,
      totalPricePaise: 108_000,
      status: "checked_in",
      bookingSource: "marketplace",
    });
    await recordConfirmedBookingLedger({
      repo,
      bookingId: b2,
      venueId,
      userId: playerId,
      bookingSource: "marketplace",
      totalPricePaise: 108_000,
      platformFeePaise: 8_000,
      idempotencyPrefix: `pay:${b2}`,
    });

    // 3) Cancelled & 100% refunded marketplace booking (₹400 + ₹32 fee) -> net 0 on ledgerBalancePaise
    const b3 = crypto.randomUUID();
    await testDb.insert(schema.bookings).values({
      id: b3,
      bookingReference: "PLY-FIN-003",
      courtId,
      userId: playerId,
      slotDate: "2026-12-29",
      startTime: "19:00",
      endTime: "20:00",
      basePricePaise: 40_000,
      platformFeePaise: 3_200,
      totalPricePaise: 43_200,
      status: "cancelled",
      bookingSource: "marketplace",
    });
    await recordConfirmedBookingLedger({
      repo,
      bookingId: b3,
      venueId,
      userId: playerId,
      bookingSource: "marketplace",
      totalPricePaise: 43_200,
      platformFeePaise: 3_200,
      idempotencyPrefix: `pay:${b3}`,
    });
    await recordFullBookingRefundLedger({
      repo,
      bookingId: b3,
      venueId,
      basePricePaise: 40_000,
      platformFeePaise: 3_200,
      totalPricePaise: 43_200,
    });

    // Settle batch 2 (2026-12-30) -> ₹1000 settled, AND add a pending ₹300 today booking so ledgerBalancePaise = 30_000
    await runT1SettlementBatch(testDb, {
      settlementDate: "2026-12-30",
      paymentProvider: new MockPaymentProvider(),
    });

    const b4 = crypto.randomUUID();
    await testDb.insert(schema.bookings).values({
      id: b4,
      bookingReference: "PLY-FIN-004",
      courtId,
      userId: playerId,
      slotDate: "2026-12-30",
      startTime: "20:00",
      endTime: "21:00",
      basePricePaise: 30_000,
      platformFeePaise: 0,
      totalPricePaise: 30_000,
      status: "confirmed",
      bookingSource: "direct_link",
    });
    await recordConfirmedBookingLedger({
      repo,
      bookingId: b4,
      venueId,
      userId: playerId,
      bookingSource: "direct_link",
      totalPricePaise: 30_000,
      platformFeePaise: 0,
      idempotencyPrefix: `pay:${b4}`,
    });

    const ownerToken = await signSessionToken({
      userId: ownerId,
      phone: "+919000000101",
      role: "venue_owner",
    });

    // Page 1 (limit=1)
    const res1 = await GET(
      new Request(
        `http://localhost/api/venue-os/venues/${venueId}/settlements?limit=1`,
        { headers: { cookie: `${SESSION_COOKIE_NAME}=${ownerToken}` } },
      ),
      { params: { id: venueId } },
    );

    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      ledgerBalancePaise: number;
      summary: {
        directLinkRevenuePaise: number;
        marketplaceGrossRevenuePaise: number;
        marketplaceCommissionPaise: number;
        totalRefundsPaise: number;
        totalSettledPaise: number;
      };
      settlements: Array<{ payoutReference: string; amountPaise: number }>;
      nextCursor: string | null;
    };

    expect(body1.ledgerBalancePaise).toBe(30_000);
    expect(body1.summary.directLinkRevenuePaise).toBe(80_000);
    expect(body1.summary.marketplaceGrossRevenuePaise).toBe(108_000);
    expect(body1.summary.marketplaceCommissionPaise).toBe(8_000);
    expect(body1.summary.totalRefundsPaise).toBe(43_200);
    expect(body1.summary.totalSettledPaise).toBe(150_000);
    expect(body1.settlements).toHaveLength(1);
    expect(body1.nextCursor).toBeTruthy();

    // Page 2 using cursor
    const res2 = await GET(
      new Request(
        `http://localhost/api/venue-os/venues/${venueId}/settlements?limit=1&cursor=${encodeURIComponent(body1.nextCursor!)}`,
        { headers: { cookie: `${SESSION_COOKIE_NAME}=${ownerToken}` } },
      ),
      { params: { id: venueId } },
    );
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as {
      settlements: Array<{ payoutReference: string }>;
      nextCursor: string | null;
    };
    expect(body2.settlements).toHaveLength(1);
    expect(body2.settlements[0]?.payoutReference).not.toBe(
      body1.settlements[0]?.payoutReference,
    );
    expect(body2.nextCursor).toBeNull();
  });

  it("rejects venue_staff and player with 403 Forbidden", async () => {
    const staffToken = await signSessionToken({
      userId: staffId,
      phone: "+919000000102",
      role: "venue_staff",
    });

    const staffRes = await GET(
      new Request(
        `http://localhost/api/venue-os/venues/${venueId}/settlements`,
        { headers: { cookie: `${SESSION_COOKIE_NAME}=${staffToken}` } },
      ),
      { params: { id: venueId } },
    );
    expect(staffRes.status).toBe(403);

    const playerToken = await signSessionToken({
      userId: playerId,
      phone: "+919876543210",
      role: "player",
    });

    const playerRes = await GET(
      new Request(
        `http://localhost/api/venue-os/venues/${venueId}/settlements`,
        { headers: { cookie: `${SESSION_COOKIE_NAME}=${playerToken}` } },
      ),
      { params: { id: venueId } },
    );
    expect(playerRes.status).toBe(403);
  });
});
