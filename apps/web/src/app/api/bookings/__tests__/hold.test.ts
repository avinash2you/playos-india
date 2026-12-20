import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import type * as PaymentOrderModule from "@/lib/bookings/payment-order";
import type * as RedisClientModule from "@/lib/redis/client";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth/session";
import { InMemorySlotLockRedis } from "@/lib/redis/client";
import { buildSlotLockKey } from "@/lib/redis/slot-lock";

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
let shouldFailOrderGateway = false;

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

vi.mock("@/lib/bookings/payment-order", async () => {
  const actual = await vi.importActual<typeof PaymentOrderModule>(
    "@/lib/bookings/payment-order",
  );
  return {
    ...actual,
    getBookingOrderCreator: () => ({
      createOrder: async (params: { amountPaise: number; receipt: string }) => {
        if (shouldFailOrderGateway) {
          throw new Error("Simulated Razorpay API outage");
        }
        return {
          providerOrderId: `order_test_${params.receipt}`,
        };
      },
    }),
  };
});

import { POST } from "../hold/route";

async function createAuthHeaders(user: {
  id: string;
  phone: string;
  role: "player" | "venue_staff" | "venue_owner" | "admin";
}) {
  const token = await signSessionToken({
    userId: user.id,
    phone: user.phone,
    role: user.role,
  });
  return {
    "content-type": "application/json",
    cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
  };
}

describe("POST /api/bookings/hold", () => {
  let venueId: string;
  let courtId: string;
  let newPlayerId: string;
  let regularPlayerId: string;
  const futureDate = "2027-01-15";

  beforeAll(async () => {
    process.env.SESSION_SECRET = "test-session-secret-with-min-32-chars-ok";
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
    shouldFailOrderGateway = false;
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

    const [p1] = await testDb
      .insert(schema.users)
      .values({ phone: "+919876543210", fullName: "New Player", role: "player" })
      .returning({ id: schema.users.id });
    newPlayerId = p1!.id;

    const [p2] = await testDb
      .insert(schema.users)
      .values({ phone: "+919876543211", fullName: "Regular Player", role: "player" })
      .returning({ id: schema.users.id });
    regularPlayerId = p2!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId: owner!.id,
        localityId: seeded.localityIds.gachibowli!,
        name: "Hold Test Arena",
        slug: "hold-test-arena",
        address: "Plot 55, Gachibowli",
        location: "SRID=4326;POINT(78.3489 17.4401)",
      })
      .returning({ id: schema.venues.id });
    venueId = venue!.id;

    await testDb.insert(schema.venueRegulars).values({
      venueId,
      userId: regularPlayerId,
      firstSource: "direct_link",
      isDirectRegular: true,
    });

    const [court] = await testDb
      .insert(schema.courts)
      .values({
        venueId,
        sportId: seeded.sportIds.badminton!,
        name: "Court 1",
        surfaceType: "BWF Synthetic Mat",
      })
      .returning({ id: schema.courts.id });
    courtId = court!.id;

    await testDb.insert(schema.pricingRules).values(
      Array.from({ length: 7 }, (_, dayOfWeek) => ({
        courtId,
        dayOfWeek,
        startTime: "06:00",
        endTime: "23:00",
        pricePaise: 50_000, // ₹500
      })),
    );
  });

  it("creates hold with 0 fee for direct_link, rejects concurrent caller with 409 SLOT_ALREADY_LOCKED", async () => {
    const player1Headers = await createAuthHeaders({
      id: newPlayerId,
      phone: "+919876543210",
      role: "player",
    });
    const player2Headers = await createAuthHeaders({
      id: regularPlayerId,
      phone: "+919876543211",
      role: "player",
    });

    const holdRes = await POST(
      new Request("http://localhost:3000/api/bookings/hold", {
        method: "POST",
        headers: player1Headers,
        body: JSON.stringify({
          courtId,
          slotDate: futureDate,
          startTime: "18:00",
          bookingSource: "direct_link",
        }),
      }),
    );

    expect(holdRes.status).toBe(201);
    const holdJson = (await holdRes.json()) as {
      bookingId: string;
      razorpayOrderId: string;
      expiresAt: string;
      basePricePaise: number;
      platformFeePaise: number;
      totalPricePaise: number;
    };

    expect(holdJson.bookingId).toBeDefined();
    expect(holdJson.razorpayOrderId).toContain("order_test_PLY-");
    expect(holdJson.basePricePaise).toBe(50_000);
    expect(holdJson.platformFeePaise).toBe(0);
    expect(holdJson.totalPricePaise).toBe(50_000);

    // Concurrent caller trying to hold same slot receives 409 SLOT_ALREADY_LOCKED
    const conflictRes = await POST(
      new Request("http://localhost:3000/api/bookings/hold", {
        method: "POST",
        headers: player2Headers,
        body: JSON.stringify({
          courtId,
          slotDate: futureDate,
          startTime: "18:00",
          bookingSource: "direct_link",
        }),
      }),
    );

    expect(conflictRes.status).toBe(409);
    const conflictJson = (await conflictRes.json()) as {
      error: { code: string; details?: { retryAfterSeconds?: number } };
    };
    expect(conflictJson.error.code).toBe("SLOT_ALREADY_LOCKED");
    expect(conflictJson.error.details?.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("applies DB commission bps (800 = 8%) for net-new marketplace player and 0 fee for venue regular", async () => {
    const newPlayerHeaders = await createAuthHeaders({
      id: newPlayerId,
      phone: "+919876543210",
      role: "player",
    });
    const regularHeaders = await createAuthHeaders({
      id: regularPlayerId,
      phone: "+919876543211",
      role: "player",
    });

    // Net-new player on marketplace pays 8% of 50000 = 4000 paise platform fee
    const marketRes = await POST(
      new Request("http://localhost:3000/api/bookings/hold", {
        method: "POST",
        headers: newPlayerHeaders,
        body: JSON.stringify({
          courtId,
          slotDate: futureDate,
          startTime: "19:00",
          bookingSource: "marketplace",
        }),
      }),
    );
    expect(marketRes.status).toBe(201);
    const marketJson = (await marketRes.json()) as {
      basePricePaise: number;
      platformFeePaise: number;
      totalPricePaise: number;
    };
    expect(marketJson.basePricePaise).toBe(50_000);
    expect(marketJson.platformFeePaise).toBe(4_000);
    expect(marketJson.totalPricePaise).toBe(54_000);

    // Venue regular booking even via marketplace pays 0% platform fee forever
    const regularRes = await POST(
      new Request("http://localhost:3000/api/bookings/hold", {
        method: "POST",
        headers: regularHeaders,
        body: JSON.stringify({
          courtId,
          slotDate: futureDate,
          startTime: "20:00",
          bookingSource: "marketplace",
        }),
      }),
    );
    expect(regularRes.status).toBe(201);
    const regularJson = (await regularRes.json()) as {
      platformFeePaise: number;
      totalPricePaise: number;
    };
    expect(regularJson.platformFeePaise).toBe(0);
    expect(regularJson.totalPricePaise).toBe(50_000);
  });

  it("releases Redis lock immediately and expires pending booking when payment gateway fails", async () => {
    shouldFailOrderGateway = true;

    const playerHeaders = await createAuthHeaders({
      id: newPlayerId,
      phone: "+919876543210",
      role: "player",
    });

    const failRes = await POST(
      new Request("http://localhost:3000/api/bookings/hold", {
        method: "POST",
        headers: playerHeaders,
        body: JSON.stringify({
          courtId,
          slotDate: futureDate,
          startTime: "21:00",
          bookingSource: "direct_link",
        }),
      }),
    );
    expect(failRes.status).toBe(500);

    const lockKey = buildSlotLockKey({
      venueId,
      courtId,
      slotDate: futureDate,
      startTime: "21:00",
    });
    expect(await sharedTestRedis.get(lockKey)).toBeNull();

    const rows = await testDb
      .select({ status: schema.bookings.status })
      .from(schema.bookings)
      .where(eq(schema.bookings.startTime, "21:00:00"));
    expect(rows[0]?.status).toBe("expired");
  });
});
