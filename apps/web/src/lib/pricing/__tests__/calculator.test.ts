import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth/session";
import {
  getIstDayOfWeek,
  resolveSlotPricePaise,
  type PricingRuleRecord,
} from "../calculator";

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

import { POST } from "../../../app/api/venue-os/pricing-rules/route";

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

describe("resolveSlotPricePaise pure calculator across all 7 IST days", () => {
  // Week starting Sunday 2026-12-20 .. Saturday 2026-12-26
  const sampleRules: PricingRuleRecord[] = [
    // Sunday (0) & Saturday (6) weekend all-day rate: ₹800 -> 80000 paise
    { dayOfWeek: 0, startTime: "06:00:00", endTime: "23:00:00", pricePaise: 80_000 },
    { dayOfWeek: 6, startTime: "06:00:00", endTime: "23:00:00", pricePaise: 80_000 },
    // Weekdays (Mon 1 .. Fri 5): Base 06:00-18:00 (₹450 -> 45000), Peak 18:00-23:00 (₹700 -> 70000)
    ...[1, 2, 3, 4, 5].flatMap((dayOfWeek) => [
      { dayOfWeek, startTime: "06:00", endTime: "18:00", pricePaise: 45_000 },
      { dayOfWeek, startTime: "18:00", endTime: "23:00", pricePaise: 70_000 },
    ]),
  ];

  it("maps IST calendar dates cleanly to Sunday(0)..Saturday(6) and resolves integer paise", () => {
    // 2026-12-20 is Sunday (0)
    expect(getIstDayOfWeek("2026-12-20")).toBe(0);
    expect(resolveSlotPricePaise(sampleRules, "2026-12-20", "10:00")).toBe(80_000);

    // 2026-12-21..25 (Mon..Fri)
    for (const dateStr of [
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
    ]) {
      expect(resolveSlotPricePaise(sampleRules, dateStr, "06:00")).toBe(45_000);
      expect(resolveSlotPricePaise(sampleRules, dateStr, "17:00")).toBe(45_000);
      expect(resolveSlotPricePaise(sampleRules, dateStr, "18:00")).toBe(70_000);
      expect(resolveSlotPricePaise(sampleRules, dateStr, "22:00")).toBe(70_000);
      expect(resolveSlotPricePaise(sampleRules, dateStr, "23:00")).toBeNull();
    }

    // 2026-12-26 is Saturday (6)
    expect(getIstDayOfWeek("2026-12-26")).toBe(6);
    expect(resolveSlotPricePaise(sampleRules, "2026-12-26", "19:00")).toBe(80_000);
  });
});

describe("POST /api/venue-os/pricing-rules", () => {
  let ownerId: string;
  let staffId: string;
  let courtId: string;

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
    ownerId = owner!.id;

    const [staff] = await testDb
      .insert(schema.users)
      .values({ phone: "+919000000333", fullName: "Staff", role: "venue_staff" })
      .returning({ id: schema.users.id });
    staffId = staff!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId,
        localityId: seeded.localityIds.gachibowli!,
        name: "Pricing Test Arena",
        slug: "pricing-test-arena",
        address: "Plot 5, Gachibowli",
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

  it("creates non-overlapping adjacent rules and returns 400 OVERLAPPING_PRICING_RULE on conflict", async () => {
    const headers = await createAuthHeaders({
      id: ownerId,
      phone: "+919000000111",
      role: "venue_owner",
    });

    const baseRes = await POST(
      new Request("http://localhost:3000/api/venue-os/pricing-rules", {
        method: "POST",
        headers,
        body: JSON.stringify({
          courtId,
          dayOfWeek: 1,
          startTime: "06:00",
          endTime: "18:00",
          pricePaise: 45_000,
        }),
      }),
    );
    expect(baseRes.status).toBe(201);

    // Adjacent 18:00-23:00 must succeed without overlap
    const peakRes = await POST(
      new Request("http://localhost:3000/api/venue-os/pricing-rules", {
        method: "POST",
        headers,
        body: JSON.stringify({
          courtId,
          dayOfWeek: 1,
          startTime: "18:00",
          endTime: "23:00",
          pricePaise: 70_000,
        }),
      }),
    );
    expect(peakRes.status).toBe(201);

    // Overlapping 17:00-20:00 must fail with 400 OVERLAPPING_PRICING_RULE
    const overlapRes = await POST(
      new Request("http://localhost:3000/api/venue-os/pricing-rules", {
        method: "POST",
        headers,
        body: JSON.stringify({
          courtId,
          dayOfWeek: 1,
          startTime: "17:00",
          endTime: "20:00",
          pricePaise: 60_000,
        }),
      }),
    );
    expect(overlapRes.status).toBe(400);
    const overlapJson = (await overlapRes.json()) as {
      error: { code: string; details?: { conflictingRule?: { id: string } } };
    };
    expect(overlapJson.error.code).toBe("OVERLAPPING_PRICING_RULE");
    expect(overlapJson.error.details?.conflictingRule?.id).toBeDefined();
  });

  it("rejects venue_staff with 403 and rejects floating-point pricePaise with 400", async () => {
    const staffHeaders = await createAuthHeaders({
      id: staffId,
      phone: "+919000000333",
      role: "venue_staff",
    });

    const staffRes = await POST(
      new Request("http://localhost:3000/api/venue-os/pricing-rules", {
        method: "POST",
        headers: staffHeaders,
        body: JSON.stringify({
          courtId,
          dayOfWeek: 2,
          startTime: "06:00",
          endTime: "22:00",
          pricePaise: 50_000,
        }),
      }),
    );
    expect(staffRes.status).toBe(403);

    const ownerHeaders = await createAuthHeaders({
      id: ownerId,
      phone: "+919000000111",
      role: "venue_owner",
    });
    const floatRes = await POST(
      new Request("http://localhost:3000/api/venue-os/pricing-rules", {
        method: "POST",
        headers: ownerHeaders,
        body: JSON.stringify({
          courtId,
          dayOfWeek: 2,
          startTime: "06:00",
          endTime: "22:00",
          pricePaise: 450.5,
        }),
      }),
    );
    expect(floatRes.status).toBe(400);
  });
});
