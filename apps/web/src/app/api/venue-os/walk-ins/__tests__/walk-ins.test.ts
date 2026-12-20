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

import { POST } from "../route";

describe("POST /api/venue-os/walk-ins", () => {
  let ownerId: string;
  let venueId: string;
  let courtId: string;
  const targetDate = "2099-12-31"; // Future Thursday -> dayOfWeek 4

  beforeAll(async () => {
    process.env.SESSION_SECRET =
      "test-session-secret-minimum-32-characters-long-1234";
    process.env.WHATSAPP_PROVIDER = "mock";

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
    ownerId = owner!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId,
        slug: "walkin-smash-club",
        name: "Walk-In Smash Club",
        localityId: seeded.localityIds.gachibowli!,
        address: "Plot 21, Gachibowli",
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

    await testDb.insert(schema.pricingRules).values({
      courtId,
      dayOfWeek: new Date(`${targetDate}T12:00:00+05:30`).getUTCDay(),
      startTime: "18:00",
      endTime: "21:00",
      pricePaise: 55_000,
    });
  });

  it("creates walk-in booking with 0 platform fee, balanced ledger, direct regular flag, and WhatsApp notification log", async () => {
    const token = await signSessionToken({
      userId: ownerId,
      phone: "+919000000101",
      role: "venue_owner",
    });

    const res = await POST(
      new Request("http://localhost/api/venue-os/walk-ins", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify({
          courtId,
          slotDate: targetDate,
          startTime: "18:00",
          customerPhone: "+919876501234",
          customerName: "Vikram WalkIn",
          paymentMethod: "cash",
        }),
      }),
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      booking: {
        id: string;
        platformFeePaise: number;
        totalPricePaise: number;
        status: string;
        bookingSource: string;
        userId: string;
        checkInPin: string;
      };
    };

    expect(body.booking.platformFeePaise).toBe(0);
    expect(body.booking.totalPricePaise).toBe(55_000);
    expect(body.booking.status).toBe("confirmed");
    expect(body.booking.bookingSource).toBe("walk_in");
    expect(body.booking.checkInPin).toMatch(/^\d{6}$/);

    // Verify venue_regulars marked is_direct_regular = true
    const [regular] = await testDb
      .select()
      .from(schema.venueRegulars)
      .where(eq(schema.venueRegulars.userId, body.booking.userId));
    expect(regular?.isDirectRegular).toBe(true);
    expect(regular?.firstSource).toBe("walk_in");

    // Verify balanced ledger entries
    const entries = await testDb
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.bookingId, body.booking.id));
    expect(entries).toHaveLength(2);
    const debitSum = entries
      .filter((e) => e.entryType === "debit")
      .reduce((acc, e) => acc + e.amountPaise, 0);
    const creditSum = entries
      .filter((e) => e.entryType === "credit")
      .reduce((acc, e) => acc + e.amountPaise, 0);
    expect(debitSum).toBe(55_000);
    expect(creditSum).toBe(55_000);

    // Verify WhatsApp notification log created
    const logs = await testDb
      .select()
      .from(schema.notificationLogs)
      .where(eq(schema.notificationLogs.bookingId, body.booking.id));
    expect(logs).toHaveLength(1);
    expect(logs[0]?.recipientPhone).toBe("+919876501234");
  });

  it("returns 409 SLOT_ALREADY_LOCKED when slot is currently held by an online checkout", async () => {
    await acquireSlotLock({
      venueId,
      courtId,
      slotDate: targetDate,
      startTime: "19:00",
      userId: "online-player-123",
    });

    const token = await signSessionToken({
      userId: ownerId,
      phone: "+919000000101",
      role: "venue_owner",
    });

    const res = await POST(
      new Request("http://localhost/api/venue-os/walk-ins", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify({
          courtId,
          slotDate: targetDate,
          startTime: "19:00",
          customerPhone: "+919876509999",
        }),
      }),
    );

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("SLOT_ALREADY_LOCKED");
  });
});
