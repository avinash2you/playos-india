import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";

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

import { POST } from "../../../app/api/internal/cron/expire-holds/route";

describe("Orphaned pending_payment expiration sweeper & cron endpoint", () => {
  let courtId: string;
  let playerId: string;

  beforeAll(async () => {
    process.env.CRON_SECRET = "test-cron-secret-with-safe-length-123";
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
        name: "Cron Test Arena",
        slug: "cron-test-arena",
        address: "Plot 7, Gachibowli",
        location: "SRID=4326;POINT(78.3489 17.4401)",
      })
      .returning({ id: schema.venues.id });

    const [court] = await testDb
      .insert(schema.courts)
      .values({
        venueId: venue!.id,
        sportId: seeded.sportIds.badminton!,
        name: "Court 1",
        surfaceType: "Synthetic Mat",
      })
      .returning({ id: schema.courts.id });
    courtId = court!.id;
  });

  it("rejects unauthorized cron requests with 401", async () => {
    const missingAuthRes = await POST(
      new Request("http://localhost:3000/api/internal/cron/expire-holds", {
        method: "POST",
      }),
    );
    expect(missingAuthRes.status).toBe(401);

    const wrongTokenRes = await POST(
      new Request("http://localhost:3000/api/internal/cron/expire-holds", {
        method: "POST",
        headers: { authorization: "Bearer wrong-secret" },
      }),
    );
    expect(wrongTokenRes.status).toBe(401);
  });

  it("expires abandoned pending_payment holds, preserves active/confirmed rows, and frees slot without PG 23505", async () => {
    const pastExpiresAt = new Date(Date.now() - 60_000);
    const futureExpiresAt = new Date(Date.now() + 240_000);

    const [abandoned] = await testDb
      .insert(schema.bookings)
      .values({
        bookingReference: "PLY-202612-EXP01",
        courtId,
        userId: playerId,
        slotDate: "2027-01-20",
        startTime: "18:00",
        endTime: "19:00",
        basePricePaise: 50_000,
        platformFeePaise: 0,
        totalPricePaise: 50_000,
        status: "pending_payment",
        bookingSource: "direct_link",
        expiresAt: pastExpiresAt,
      })
      .returning({ id: schema.bookings.id });

    const [activeHold] = await testDb
      .insert(schema.bookings)
      .values({
        bookingReference: "PLY-202612-ACT01",
        courtId,
        userId: playerId,
        slotDate: "2027-01-20",
        startTime: "19:00",
        endTime: "20:00",
        basePricePaise: 50_000,
        platformFeePaise: 0,
        totalPricePaise: 50_000,
        status: "pending_payment",
        bookingSource: "direct_link",
        expiresAt: futureExpiresAt,
      })
      .returning({ id: schema.bookings.id });

    const [confirmed] = await testDb
      .insert(schema.bookings)
      .values({
        bookingReference: "PLY-202612-CNF01",
        courtId,
        userId: playerId,
        slotDate: "2027-01-20",
        startTime: "20:00",
        endTime: "21:00",
        basePricePaise: 50_000,
        platformFeePaise: 0,
        totalPricePaise: 50_000,
        status: "confirmed",
        bookingSource: "direct_link",
      })
      .returning({ id: schema.bookings.id });

    const cronRes = await POST(
      new Request("http://localhost:3000/api/internal/cron/expire-holds", {
        method: "POST",
        headers: {
          authorization: `Bearer ${process.env.CRON_SECRET}`,
        },
      }),
    );

    expect(cronRes.status).toBe(200);
    const cronJson = (await cronRes.json()) as {
      expiredCount: number;
      expiredIds: string[];
    };
    expect(cronJson.expiredCount).toBe(1);
    expect(cronJson.expiredIds).toEqual([abandoned!.id]);

    const [abandonedAfter] = await testDb
      .select({ status: schema.bookings.status })
      .from(schema.bookings)
      .where(eq(schema.bookings.id, abandoned!.id));
    const [activeAfter] = await testDb
      .select({ status: schema.bookings.status })
      .from(schema.bookings)
      .where(eq(schema.bookings.id, activeHold!.id));
    const [confirmedAfter] = await testDb
      .select({ status: schema.bookings.status })
      .from(schema.bookings)
      .where(eq(schema.bookings.id, confirmed!.id));

    expect(abandonedAfter?.status).toBe("expired");
    expect(activeAfter?.status).toBe("pending_payment");
    expect(confirmedAfter?.status).toBe("confirmed");

    // Re-booking the exact freed slot (2027-01-20 18:00) must succeed without PG 23505
    const [rebooked] = await testDb
      .insert(schema.bookings)
      .values({
        bookingReference: "PLY-202612-NEW01",
        courtId,
        userId: playerId,
        slotDate: "2027-01-20",
        startTime: "18:00",
        endTime: "19:00",
        basePricePaise: 50_000,
        platformFeePaise: 0,
        totalPricePaise: 50_000,
        status: "confirmed",
        bookingSource: "direct_link",
      })
      .returning({ id: schema.bookings.id });
    expect(rebooked?.id).toBeDefined();
  });
});
