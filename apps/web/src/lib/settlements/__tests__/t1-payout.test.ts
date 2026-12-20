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
import {
  MockPaymentProvider,
  recordConfirmedBookingLedger,
  type PaymentProvider,
} from "@playos/payments";
import { createDrizzleLedgerRepository } from "@/lib/payments/drizzle-ledger-repo";
import {
  computeEligibleVenuePayablePaise,
  runT1SettlementBatch,
} from "../t1-payout";
import { POST as cronPost } from "@/app/api/internal/cron/settlements/route";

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

describe("T+1 RazorpayX Batch Payout Job & Cron Endpoint", () => {
  let ownerId: string;
  let playerId: string;
  let venueId: string;
  let courtId: string;

  beforeAll(async () => {
    process.env.CRON_SECRET = "test-cron-secret-value-123456";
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
        slug: "settlement-arena",
        name: "Settlement Arena",
        localityId: seeded.localityIds.gachibowli!,
        address: "Plot 88, Gachibowli",
        location: "SRID=4326;POINT(78.34 17.44)",
        upiId: "settlement@icici",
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

  async function recordConfirmedBooking(params: {
    slotDate: string;
    startTime: string;
    basePaise: number;
    feePaise: number;
    ref: string;
  }) {
    const bookingId = crypto.randomUUID();
    await testDb.insert(schema.bookings).values({
      id: bookingId,
      bookingReference: params.ref,
      courtId,
      userId: playerId,
      slotDate: params.slotDate,
      startTime: params.startTime,
      endTime: "19:00",
      basePricePaise: params.basePaise,
      platformFeePaise: params.feePaise,
      totalPricePaise: params.basePaise + params.feePaise,
      status: "confirmed",
      bookingSource: params.feePaise === 0 ? "direct_link" : "marketplace",
    });

    await recordConfirmedBookingLedger({
      repo: createDrizzleLedgerRepository(testDb),
      bookingId,
      venueId,
      userId: playerId,
      bookingSource: params.feePaise === 0 ? "direct_link" : "marketplace",
      totalPricePaise: params.basePaise + params.feePaise,
      platformFeePaise: params.feePaise,
      idempotencyPrefix: `pay:${bookingId}`,
    });
  }

  it("computes exact paise T+1 balance, posts balanced settle_ ledger rows, and skips idempotently on re-run", async () => {
    // Yesterday T-1 bookings (eligible for settlement on 2026-12-30):
    // Booking 1: ₹700 direct -> venue_payable = 70_000
    await recordConfirmedBooking({
      slotDate: "2026-12-29",
      startTime: "17:00",
      basePaise: 70_000,
      feePaise: 0,
      ref: "PLY-T1-001",
    });
    // Booking 2: ₹1000 marketplace + ₹80 fee -> venue_payable = 100_000
    await recordConfirmedBooking({
      slotDate: "2026-12-29",
      startTime: "18:00",
      basePaise: 100_000,
      feePaise: 8_000,
      ref: "PLY-T1-002",
    });
    // Booking 3: Today 2026-12-30 booking -> NOT eligible for T+1 batch on 2026-12-30
    await recordConfirmedBooking({
      slotDate: "2026-12-30",
      startTime: "18:00",
      basePaise: 50_000,
      feePaise: 0,
      ref: "PLY-T0-003",
    });

    const eligibleBefore = await computeEligibleVenuePayablePaise(
      testDb,
      venueId,
      "2026-12-30",
    );
    expect(eligibleBefore).toBe(170_000);

    const run1 = await runT1SettlementBatch(testDb, {
      settlementDate: "2026-12-30",
      paymentProvider: new MockPaymentProvider(),
    });

    expect(run1.settledCount).toBe(1);
    expect(run1.failedCount).toBe(0);
    expect(run1.results[0]?.amountPaise).toBe(170_000);
    expect(run1.results[0]?.status).toBe("settled");

    // Verify venue_payable eligible T+1 balance is now exact 0
    const eligibleAfter = await computeEligibleVenuePayablePaise(
      testDb,
      venueId,
      "2026-12-30",
    );
    expect(eligibleAfter).toBe(0);

    // Verify balanced settlement ledger entries
    const settlementRows = await testDb
      .select()
      .from(schema.venueSettlements)
      .where(eq(schema.venueSettlements.venueId, venueId));
    expect(settlementRows).toHaveLength(1);
    expect(settlementRows[0]?.amountPaise).toBe(170_000);
    expect(settlementRows[0]?.status).toBe("settled");

    const allLedger = await testDb.select().from(schema.ledgerEntries);
    const debitSum = allLedger
      .filter((l) => l.entryType === "debit")
      .reduce((s, l) => s + l.amountPaise, 0);
    const creditSum = allLedger
      .filter((l) => l.entryType === "credit")
      .reduce((s, l) => s + l.amountPaise, 0);
    expect(debitSum).toBe(creditSum);
    expect(
      allLedger.some((l) =>
        l.idempotencyKey.startsWith(
          `settle_${settlementRows[0]!.payoutReference}`,
        ),
      ),
    ).toBe(true);

    // Re-running same payout_reference is strictly idempotent
    const run2 = await runT1SettlementBatch(testDb, {
      settlementDate: "2026-12-30",
      paymentProvider: new MockPaymentProvider(),
    });
    expect(run2.settledCount).toBe(0);
    expect(run2.results[0]?.status).toBe("skipped_already_settled");
  });

  it("marks failed payout without debiting venue_payable and enforces CRON_SECRET on cron endpoint", async () => {
    await recordConfirmedBooking({
      slotDate: "2026-12-29",
      startTime: "18:00",
      basePaise: 60_000,
      feePaise: 0,
      ref: "PLY-FAIL-01",
    });

    const failingProvider: PaymentProvider = {
      providerName: "mock",
      createOrder: vi.fn(),
      verifyWebhookSignature: vi.fn(),
      initiateRefund: vi.fn(),
      createPayout: vi.fn().mockRejectedValue(new Error("RazorpayX 503 timeout")),
    };

    const failRun = await runT1SettlementBatch(testDb, {
      settlementDate: "2026-12-30",
      paymentProvider: failingProvider,
    });

    expect(failRun.failedCount).toBe(1);
    expect(failRun.results[0]?.status).toBe("failed");

    // Balance remains unsettled when payout fails
    expect(
      await computeEligibleVenuePayablePaise(testDb, venueId, "2026-12-30"),
    ).toBe(60_000);

    // Cron route auth guard
    const unauthRes = await cronPost(
      new Request("http://localhost/api/internal/cron/settlements"),
    );
    expect(unauthRes.status).toBe(401);

    const authRes = await cronPost(
      new Request(
        "http://localhost/api/internal/cron/settlements?date=2026-12-30",
        {
          method: "POST",
          headers: { authorization: "Bearer test-cron-secret-value-123456" },
        },
      ),
    );
    expect(authRes.status).toBe(200);
    const cronBody = (await authRes.json()) as { settledCount: number };
    expect(cronBody.settledCount).toBe(1);
  });
});
