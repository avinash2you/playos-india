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
import { InMemorySlotLockRedis } from "@/lib/redis/client";
import { acquireSlotLock } from "@/lib/redis/slot-lock";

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

describe("GET /api/venue-os/venues/[id]/grid", () => {
  let ownerId: string;
  let otherOwnerId: string;
  let playerId: string;
  let venueId: string;
  let court1Id: string;
  let court2Id: string;

  const targetDate = "2026-12-30"; // Wednesday -> weekday rule (3)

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
    const [otherOwner] = await testDb
      .insert(schema.users)
      .values({ phone: "+919000000102", role: "venue_owner" })
      .returning({ id: schema.users.id });
    const [player] = await testDb
      .insert(schema.users)
      .values({
        phone: "+919876543210",
        fullName: "Arjun Rao",
        role: "player",
      })
      .returning({ id: schema.users.id });

    ownerId = owner!.id;
    otherOwnerId = otherOwner!.id;
    playerId = player!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId,
        slug: "desk-grid-arena",
        name: "Desk Grid Arena",
        localityId: seeded.localityIds.gachibowli!,
        address: "Plot 99, Gachibowli",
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
          name: "Court A",
          surfaceType: "Synthetic Mat",
          isActive: true,
        },
        {
          venueId,
          sportId: seeded.sportIds.badminton!,
          name: "Court B",
          surfaceType: "Maple Wood",
          isActive: true,
        },
      ])
      .returning({ id: schema.courts.id, name: schema.courts.name });

    court1Id = insertedCourts.find((c) => c.name === "Court A")!.id;
    court2Id = insertedCourts.find((c) => c.name === "Court B")!.id;

    // Wednesday = dayOfWeek 3
    await testDb.insert(schema.pricingRules).values([
      {
        courtId: court1Id,
        dayOfWeek: 3,
        startTime: "18:00",
        endTime: "21:00",
        pricePaise: 60_000,
      },
      {
        courtId: court2Id,
        dayOfWeek: 3,
        startTime: "18:00",
        endTime: "20:00",
        pricePaise: 80_000,
      },
    ]);
  });

  it("merges confirmed, checked_in, live Redis held, and available slots grouped by court", async () => {
    const token = await signSessionToken({
      userId: ownerId,
      phone: "+919000000101",
      role: "venue_owner",
    });

    await testDb.insert(schema.bookings).values([
      {
        bookingReference: "PLY-202612-CONF01",
        courtId: court1Id,
        userId: playerId,
        slotDate: targetDate,
        startTime: "18:00",
        endTime: "19:00",
        basePricePaise: 60_000,
        platformFeePaise: 0,
        totalPricePaise: 60_000,
        status: "confirmed",
        bookingSource: "direct_link",
        checkInPin: "111222",
      },
      {
        bookingReference: "PLY-202612-CHKIN1",
        courtId: court1Id,
        userId: playerId,
        slotDate: targetDate,
        startTime: "19:00",
        endTime: "20:00",
        basePricePaise: 60_000,
        platformFeePaise: 0,
        totalPricePaise: 60_000,
        status: "checked_in",
        bookingSource: "walk_in",
        checkInPin: "333444",
        checkedInAt: new Date(),
      },
    ]);

    // Live Redis hold without a committed booking on Court B 18:00
    await acquireSlotLock({
      venueId,
      courtId: court2Id,
      slotDate: targetDate,
      startTime: "18:00",
      userId: playerId,
    });

    const res = await GET(
      new Request(
        `http://localhost/api/venue-os/venues/${venueId}/grid?date=${targetDate}`,
        {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
        },
      ),
      { params: { id: venueId } },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      date: string;
      courts: Array<{
        courtId: string;
        courtName: string;
        slots: Array<{
          startTime: string;
          status: string;
          bookingReference: string | null;
          bookingSource: string | null;
          customerPhone: string | null;
          holdUserId: string | null;
        }>;
      }>;
    };

    expect(body.date).toBe(targetDate);
    expect(body.courts).toHaveLength(2);

    const courtA = body.courts.find((c) => c.courtId === court1Id)!;
    expect(courtA.slots.map((s) => `${s.startTime}:${s.status}`)).toEqual([
      "18:00:confirmed",
      "19:00:checked_in",
      "20:00:available",
    ]);
    expect(courtA.slots[0]?.bookingReference).toBe("PLY-202612-CONF01");
    expect(courtA.slots[0]?.customerPhone).toBe("+919876543210");
    expect(courtA.slots[1]?.bookingSource).toBe("walk_in");

    const courtB = body.courts.find((c) => c.courtId === court2Id)!;
    expect(courtB.slots.map((s) => `${s.startTime}:${s.status}`)).toEqual([
      "18:00:held",
      "19:00:available",
    ]);
    expect(courtB.slots[0]?.holdUserId).toBe(playerId);
  });

  it("rejects players and unrelated venue owners/staff with 403 Forbidden", async () => {
    const playerToken = await signSessionToken({
      userId: playerId,
      phone: "+919876543210",
      role: "player",
    });

    const playerRes = await GET(
      new Request(
        `http://localhost/api/venue-os/venues/${venueId}/grid?date=${targetDate}`,
        {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${playerToken}` },
        },
      ),
      { params: { id: venueId } },
    );
    expect(playerRes.status).toBe(403);

    const otherStaffToken = await signSessionToken({
      userId: otherOwnerId,
      phone: "+919000000102",
      role: "venue_staff",
    });

    const staffRes = await GET(
      new Request(
        `http://localhost/api/venue-os/venues/${venueId}/grid?date=${targetDate}`,
        {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${otherStaffToken}` },
        },
      ),
      { params: { id: venueId } },
    );
    expect(staffRes.status).toBe(403);
  });
});
