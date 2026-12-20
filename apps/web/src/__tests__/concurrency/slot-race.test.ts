import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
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
import type * as PaymentOrderModule from "@/lib/bookings/payment-order";
import type * as RedisClientModule from "@/lib/redis/client";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth/session";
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
let sharedTestRedis = new InMemorySlotLockRedis();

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
      createOrder: async (params: { amountPaise: number; receipt: string }) => ({
        providerOrderId: `order_race_${params.receipt}`,
      }),
    }),
  };
});

import { POST } from "@/app/api/bookings/hold/route";

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const maybe = error as { code?: unknown; cause?: unknown };
  if (maybe.code === "23505") {
    return true;
  }
  if (maybe.cause && typeof maybe.cause === "object") {
    return (maybe.cause as { code?: unknown }).code === "23505";
  }
  return false;
}

describe("50-Concurrent-Request Slot Race & Direct DB Constraint Suite", () => {
  let courtId: string;
  let playerAuthHeaders: Array<Record<string, string>> = [];
  let playerIds: string[] = [];
  const targetDate = "2099-06-15";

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
    sharedTestRedis = new InMemorySlotLockRedis();
    playerAuthHeaders = [];
    playerIds = [];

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
      .values({ phone: "+919000000100", role: "venue_owner" })
      .returning({ id: schema.users.id });

    const playerValues = Array.from({ length: 50 }, (_, idx) => ({
      phone: `+91987651${idx.toString().padStart(4, "0")}`,
      fullName: `Race Player ${idx}`,
      role: "player" as const,
    }));

    const insertedPlayers = await testDb
      .insert(schema.users)
      .values(playerValues)
      .returning({ id: schema.users.id, phone: schema.users.phone });

    for (const p of insertedPlayers) {
      playerIds.push(p.id);
      const token = await signSessionToken({
        userId: p.id,
        phone: p.phone,
        role: "player",
      });
      playerAuthHeaders.push({
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      });
    }

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId: owner!.id,
        slug: "race-condition-arena",
        name: "Race Condition Arena",
        localityId: seeded.localityIds.gachibowli!,
        address: "Financial District",
        location: "SRID=4326;POINT(78.34 17.44)",
        isActive: true,
      })
      .returning({ id: schema.venues.id });

    const [court] = await testDb
      .insert(schema.courts)
      .values({
        venueId: venue!.id,
        sportId: seeded.sportIds.badminton!,
        name: "Center Court",
        surfaceType: "Synthetic Mat",
        isActive: true,
      })
      .returning({ id: schema.courts.id });

    courtId = court!.id;

    const istDayOfWeek = new Date(`${targetDate}T12:00:00+05:30`).getUTCDay();
    await testDb.insert(schema.pricingRules).values({
      courtId,
      dayOfWeek: istDayOfWeek,
      startTime: "16:00",
      endTime: "22:00",
      pricePaise: 70_000,
    });
  });

  it("enforces exactly 1 winner (201) and 49 409 SLOT_ALREADY_LOCKED conflicts across 3 consecutive 50-way races", async () => {
    const raceHours = ["17:00", "18:00", "19:00"] as const;

    for (const startTime of raceHours) {
      const responses = await Promise.all(
        playerAuthHeaders.map((headers) =>
          POST(
            new Request("http://localhost/api/bookings/hold", {
              method: "POST",
              headers,
              body: JSON.stringify({
                courtId,
                slotDate: targetDate,
                startTime,
                bookingSource: "direct_link",
              }),
            }),
          ),
        ),
      );

      const statuses = responses.map((r) => r.status);
      const winners = statuses.filter((s) => s === 200 || s === 201);
      const conflicts = statuses.filter((s) => s === 409);

      expect(winners).toHaveLength(1);
      expect(conflicts).toHaveLength(49);

      const conflictBodies = await Promise.all(
        responses.filter((r) => r.status === 409).map((r) => r.json()),
      );
      for (const body of conflictBodies as Array<{ error: { code: string } }>) {
        expect(body.error.code).toBe("SLOT_ALREADY_LOCKED");
      }

      const activeDbRows = await testDb
        .select({ id: schema.bookings.id })
        .from(schema.bookings)
        .where(
          and(
            eq(schema.bookings.courtId, courtId),
            eq(schema.bookings.slotDate, targetDate),
            eq(schema.bookings.startTime, `${startTime}:00`),
          ),
        );
      expect(activeDbRows).toHaveLength(1);
    }
  });

  it("proves PostgreSQL unique_active_court_slot rejects 9 of 10 concurrent direct SQL inserts bypassing Redis with SQLSTATE 23505", async () => {
    const results = await Promise.allSettled(
      playerIds.slice(0, 10).map((userId, index) =>
        testDb
          .insert(schema.bookings)
          .values({
            bookingReference: `PLY-PG-RACE-${index}`,
            courtId,
            userId,
            slotDate: targetDate,
            startTime: "20:00",
            endTime: "21:00",
            basePricePaise: 70_000,
            platformFeePaise: 0,
            totalPricePaise: 70_000,
            status: "confirmed",
            bookingSource: "direct_link",
          })
          .returning({ id: schema.bookings.id }),
      ),
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(9);

    for (const rej of rejected) {
      if (rej.status === "rejected") {
        expect(isPgUniqueViolation(rej.reason)).toBe(true);
      }
    }

    const dbRows = await testDb
      .select({ id: schema.bookings.id })
      .from(schema.bookings)
      .where(
        and(
          eq(schema.bookings.courtId, courtId),
          eq(schema.bookings.slotDate, targetDate),
          eq(schema.bookings.startTime, "20:00:00"),
        ),
      );
    expect(dbRows).toHaveLength(1);
  });
});
