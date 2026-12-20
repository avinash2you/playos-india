import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import type * as RedisClientModule from "@/lib/redis/client";
import { InMemorySlotLockRedis } from "@/lib/redis/client";
import { acquireSlotLock } from "@/lib/redis/slot-lock";
import {
  getCurrentIstDateString,
  getPublicVenueSlotMatrix,
  resolveSlotStatus,
} from "../slot-matrix";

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

import { GET as getPublicVenue } from "../../../app/api/public/venues/[slug]/route";
import { GET as getPublicSlots } from "../../../app/api/public/venues/[slug]/slots/route";

describe("IST slot matrix availability & pricing", () => {
  let venueId: string;
  let courtId: string;
  let playerId: string;
  const venueSlug = "gachibowli-smash-test";

  beforeAll(async () => {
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
        name: "Gachibowli Smash Test",
        slug: venueSlug,
        address: "Plot 14, Gachibowli, Hyderabad",
        location: "SRID=4326;POINT(78.3489 17.4401)",
        isActive: true,
      })
      .returning({ id: schema.venues.id });
    venueId = venue!.id;

    await testDb.insert(schema.venues).values({
      ownerId: owner!.id,
      localityId: seeded.localityIds.gachibowli!,
      name: "Inactive Venue",
      slug: "inactive-venue",
      address: "Plot 99, Gachibowli",
      location: "SRID=4326;POINT(78.3489 17.4401)",
      isActive: false,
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

    // Configure DB pricing rules across all 7 days: base 06-18 (₹450 = 45000), peak 18-22 (₹700 = 70000)
    await testDb.insert(schema.pricingRules).values(
      Array.from({ length: 7 }, (_, dayOfWeek) => [
        {
          courtId,
          dayOfWeek,
          startTime: "06:00",
          endTime: "18:00",
          pricePaise: 45_000,
        },
        {
          courtId,
          dayOfWeek,
          startTime: "18:00",
          endTime: "22:00",
          pricePaise: 70_000,
        },
      ]).flat(),
    );
  });

  it("handles IST midnight boundaries (18:29 UTC -> same day IST, 18:31 UTC -> next day IST)", () => {
    const beforeIstMidnight = new Date("2026-12-20T18:29:00.000Z"); // 23:59 IST on Dec 20
    const afterIstMidnight = new Date("2026-12-20T18:31:00.000Z"); // 00:01 IST on Dec 21

    expect(getCurrentIstDateString(beforeIstMidnight)).toBe("2026-12-20");
    expect(getCurrentIstDateString(afterIstMidnight)).toBe("2026-12-21");

    expect(
      resolveSlotStatus({
        bookingStatus: "confirmed",
        hasRedisHold: true,
      }),
    ).toBe("booked");
  });

  it("returns 404 for unknown/inactive venues and 400 INVALID_DATE for past IST dates", async () => {
    const missingRes = await getPublicVenue(
      new Request("http://localhost:3000/api/public/venues/does-not-exist"),
      { params: { slug: "does-not-exist" } },
    );
    expect(missingRes.status).toBe(404);

    const inactiveRes = await getPublicVenue(
      new Request("http://localhost:3000/api/public/venues/inactive-venue"),
      { params: { slug: "inactive-venue" } },
    );
    expect(inactiveRes.status).toBe(404);

    const validRes = await getPublicVenue(
      new Request(`http://localhost:3000/api/public/venues/${venueSlug}`),
      { params: { slug: venueSlug } },
    );
    expect(validRes.status).toBe(200);

    const pastSlotsRes = await getPublicSlots(
      new Request(
        `http://localhost:3000/api/public/venues/${venueSlug}/slots?date=2020-01-01`,
      ),
      { params: { slug: venueSlug } },
    );
    expect(pastSlotsRes.status).toBe(400);
    const errJson = (await pastSlotsRes.json()) as {
      error: { code: string };
    };
    expect(errJson.error.code).toBe("INVALID_DATE");
  });

  it("merges booked > held > available precedence with DB pricing rules and batch Redis MGET", async () => {
    const now = new Date("2026-12-20T09:00:00.000Z"); // 14:30 IST on 2026-12-20
    const targetDate = "2026-12-21";

    // 07:00 is confirmed in PG -> booked
    await testDb.insert(schema.bookings).values({
      bookingReference: "PLY-202612-0001",
      courtId,
      userId: playerId,
      slotDate: targetDate,
      startTime: "07:00",
      endTime: "08:00",
      basePricePaise: 45_000,
      platformFeePaise: 0,
      totalPricePaise: 45_000,
      status: "confirmed",
      bookingSource: "direct_link",
    });

    // 18:00 is locked in Redis -> held
    await acquireSlotLock({
      venueId,
      courtId,
      slotDate: targetDate,
      startTime: "18:00",
      userId: playerId,
      redisClient: sharedTestRedis,
    });

    // 19:00 is BOTH confirmed in PG and locked in Redis -> booked MUST win over held
    await testDb.insert(schema.bookings).values({
      bookingReference: "PLY-202612-0002",
      courtId,
      userId: playerId,
      slotDate: targetDate,
      startTime: "19:00",
      endTime: "20:00",
      basePricePaise: 70_000,
      platformFeePaise: 0,
      totalPricePaise: 70_000,
      status: "confirmed",
      bookingSource: "direct_link",
    });
    await acquireSlotLock({
      venueId,
      courtId,
      slotDate: targetDate,
      startTime: "19:00",
      userId: playerId,
      redisClient: sharedTestRedis,
    });

    const matrix = await getPublicVenueSlotMatrix({
      db: testDb,
      slug: venueSlug,
      date: targetDate,
      sportSlug: "badminton",
      redisClient: sharedTestRedis,
      now,
    });

    expect(matrix).not.toBeNull();
    const slots = matrix!.courts[0]!.slots;

    // 06:00..21:00 = 16 hourly slots from DB rules
    expect(slots).toHaveLength(16);

    const slot06 = slots.find((s) => s.startTime === "06:00");
    const slot07 = slots.find((s) => s.startTime === "07:00");
    const slot18 = slots.find((s) => s.startTime === "18:00");
    const slot19 = slots.find((s) => s.startTime === "19:00");

    expect(slot06).toEqual({
      startTime: "06:00",
      endTime: "07:00",
      pricePaise: 45_000,
      status: "available",
    });
    expect(slot07?.status).toBe("booked");
    expect(slot18).toEqual({
      startTime: "18:00",
      endTime: "19:00",
      pricePaise: 70_000,
      status: "held",
    });
    expect(slot19?.status).toBe("booked");
  });
});
