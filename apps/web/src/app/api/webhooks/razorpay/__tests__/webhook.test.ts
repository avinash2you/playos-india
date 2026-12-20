import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import { DEFAULT_MOCK_WEBHOOK_SECRET } from "@playos/payments";
import type * as RedisClientModule from "@/lib/redis/client";
import { InMemorySlotLockRedis } from "@/lib/redis/client";
import { acquireSlotLock, buildSlotLockKey } from "@/lib/redis/slot-lock";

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
const sharedTestRedis = new InMemorySlotLockRedis();

vi.mock("@playos/db", async () => {
  const actual = await vi.importActual<typeof DbModule>("@playos/db");
  return {
    ...actual,
    getDb: () => testDb,
  };
});

vi.mock("@/lib/redis/client", async () => {
  const actual = await vi.importActual<typeof RedisClientModule>(
    "@/lib/redis/client",
  );
  return {
    ...actual,
    getSlotLockRedisClient: () => sharedTestRedis,
  };
});

import { POST } from "../route";

function signWebhook(rawBody: string, secret = DEFAULT_MOCK_WEBHOOK_SECRET): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

describe("POST /api/webhooks/razorpay idempotent handler", () => {
  let venueId: string;
  let courtId: string;
  let playerId: string;
  let bookingId: string;
  const orderId = "order_webhook_test_1";

  beforeAll(async () => {
    process.env.PAYMENT_PROVIDER = "mock";
    process.env.RAZORPAY_WEBHOOK_SECRET = DEFAULT_MOCK_WEBHOOK_SECRET;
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
    sharedTestRedis.clear();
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
      .values({ phone: "+919000000111", fullName: "Owner", role: "venue_owner" })
      .returning({ id: schema.users.id });

    const [player] = await testDb
      .insert(schema.users)
      .values({ phone: "+919876543210", fullName: "Player", role: "player" })
      .returning({ id: schema.users.id });
    playerId = player!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId: owner!.id,
        localityId: seeded.localityIds.gachibowli!,
        name: "Webhook Arena",
        slug: "webhook-arena",
        address: "Plot 21, Gachibowli",
        location: "SRID=4326;POINT(78.3489 17.4401)",
      })
      .returning({ id: schema.venues.id });
    venueId = venue!.id;

    await testDb.insert(schema.ledgerAccounts).values({
      venueId,
      accountType: "venue_payable",
      currency: "INR",
    });

    const [court] = await testDb
      .insert(schema.courts)
      .values({
        venueId,
        sportId: seeded.sportIds.badminton!,
        name: "Court 1",
        surfaceType: "Synthetic Mat",
      })
      .returning({ id: schema.courts.id });
    courtId = court!.id;

    const [booking] = await testDb
      .insert(schema.bookings)
      .values({
        bookingReference: "PLY-202701-WH01",
        courtId,
        userId: playerId,
        slotDate: "2027-01-25",
        startTime: "18:00",
        endTime: "19:00",
        basePricePaise: 50_000,
        platformFeePaise: 4_000,
        totalPricePaise: 54_000,
        status: "pending_payment",
        bookingSource: "marketplace",
        razorpayOrderId: orderId,
        expiresAt: new Date(Date.now() + 300_000),
      })
      .returning({ id: schema.bookings.id });
    bookingId = booking!.id;

    await acquireSlotLock({
      venueId,
      courtId,
      slotDate: "2027-01-25",
      startTime: "18:00",
      userId: playerId,
      redisClient: sharedTestRedis,
    });
  });

  it("rejects invalid webhook signatures with 400 INVALID_SIGNATURE and mutates zero DB rows", async () => {
    const rawBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: { entity: { id: "pay_tampered_1", order_id: orderId } },
      },
    });

    const res = await POST(
      new Request("http://localhost:3000/api/webhooks/razorpay", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-razorpay-signature": "invalid-signature-hex",
        },
        body: rawBody,
      }),
    );

    expect(res.status).toBe(400);
    const errJson = (await res.json()) as { error: { code: string } };
    expect(errJson.error.code).toBe("INVALID_SIGNATURE");

    const [bookingRow] = await testDb
      .select({ status: schema.bookings.status })
      .from(schema.bookings)
      .where(eq(schema.bookings.id, bookingId));
    expect(bookingRow?.status).toBe("pending_payment");

    expect(await testDb.select().from(schema.webhookEvents)).toHaveLength(0);
    expect(await testDb.select().from(schema.ledgerEntries)).toHaveLength(0);
  });

  it("handles 3 sequential and concurrent webhook replays idempotently with 1 confirmation, 1 balanced ledger group, and Redis unlock", async () => {
    const rawBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_captured_001",
            order_id: orderId,
          },
        },
      },
    });
    const sig = signWebhook(rawBody);

    const makeRequest = () =>
      new Request("http://localhost:3000/api/webhooks/razorpay", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-razorpay-signature": sig,
        },
        body: rawBody,
      });

    // Fire 2 concurrent replays simultaneously, then 1 more sequential replay
    const [concurrentA, concurrentB] = await Promise.all([
      POST(makeRequest()),
      POST(makeRequest()),
    ]);
    const sequentialC = await POST(makeRequest());

    expect(concurrentA.status).toBe(200);
    expect(concurrentB.status).toBe(200);
    expect(sequentialC.status).toBe(200);

    const events = await testDb
      .select()
      .from(schema.webhookEvents)
      .where(eq(schema.webhookEvents.eventKey, "rzp_pay_pay_captured_001"));
    expect(events).toHaveLength(1);

    const [confirmedBooking] = await testDb
      .select({
        status: schema.bookings.status,
        razorpayPaymentId: schema.bookings.razorpayPaymentId,
        expiresAt: schema.bookings.expiresAt,
      })
      .from(schema.bookings)
      .where(eq(schema.bookings.id, bookingId));

    expect(confirmedBooking?.status).toBe("confirmed");
    expect(confirmedBooking?.razorpayPaymentId).toBe("pay_captured_001");
    expect(confirmedBooking?.expiresAt).toBeNull();

    // Marketplace booking (50,000 + 4,000) produces exactly 3 ledger entries (1 debit + 2 credits)
    const entries = await testDb.select().from(schema.ledgerEntries);
    expect(entries).toHaveLength(3);

    const [sums] = await testDb
      .select({
        debits: sql<string>`COALESCE(SUM(CASE WHEN ${schema.ledgerEntries.entryType} = 'debit' THEN ${schema.ledgerEntries.amountPaise} ELSE 0 END), 0)`,
        credits: sql<string>`COALESCE(SUM(CASE WHEN ${schema.ledgerEntries.entryType} = 'credit' THEN ${schema.ledgerEntries.amountPaise} ELSE 0 END), 0)`,
      })
      .from(schema.ledgerEntries);

    expect(Number(sums?.debits)).toBe(54_000);
    expect(Number(sums?.credits)).toBe(54_000);

    // Redis lock cleared post-commit
    const lockKey = buildSlotLockKey({
      venueId,
      courtId,
      slotDate: "2027-01-25",
      startTime: "18:00",
    });
    expect(await sharedTestRedis.get(lockKey)).toBeNull();
  });

  it("attributes venue_regulars for direct_link webhooks and computes 0 fee", async () => {
    const directOrderId = "order_direct_002";
    const [directBooking] = await testDb
      .insert(schema.bookings)
      .values({
        bookingReference: "PLY-202701-DIR2",
        courtId,
        userId: playerId,
        slotDate: "2027-01-26",
        startTime: "19:00",
        endTime: "20:00",
        basePricePaise: 45_000,
        platformFeePaise: 0,
        totalPricePaise: 45_000,
        status: "pending_payment",
        bookingSource: "direct_link",
        razorpayOrderId: directOrderId,
        expiresAt: new Date(Date.now() + 300_000),
      })
      .returning({ id: schema.bookings.id });

    const rawBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: { entity: { id: "pay_direct_002", order_id: directOrderId } },
      },
    });
    const res = await POST(
      new Request("http://localhost:3000/api/webhooks/razorpay", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-razorpay-signature": signWebhook(rawBody),
        },
        body: rawBody,
      }),
    );

    expect(res.status).toBe(200);

    const regulars = await testDb
      .select()
      .from(schema.venueRegulars)
      .where(
        and(
          eq(schema.venueRegulars.venueId, venueId),
          eq(schema.venueRegulars.userId, playerId),
        ),
      );
    expect(regulars).toHaveLength(1);
    expect(regulars[0]?.isDirectRegular).toBe(true);

    const ledgerRows = await testDb
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.bookingId, directBooking!.id));
    expect(ledgerRows).toHaveLength(2);
  });
});
