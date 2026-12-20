import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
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

import { GET } from "../route";

describe("GET /api/public/config", () => {
  beforeAll(async () => {
    testPg = new PGlite();
    const coreSql = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../../../../packages/db/migrations/0001_core_tables.sql",
      ),
      "utf8",
    );
    const ledgerSql = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../../../../packages/db/migrations/0002_ledger_and_ops.sql",
      ),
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
    await schema.seedProdReference(testDb);
  });

  it("returns active West Hyderabad localities, 3 launch sports, and s-maxage cache header", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, s-maxage=60, stale-while-revalidate=300",
    );

    const body = (await response.json()) as {
      cities: Array<{ id: string; name: string; slug: string; state: string }>;
      localities: Array<{ id: string; slug: string; centerLat: number | null; centerLng: number | null }>;
      sports: Array<{ id: string; slug: string; displayName: string }>;
    };

    expect(body.cities.map((city) => city.slug)).toEqual(["hyderabad"]);
    expect(body.localities.map((loc) => loc.slug).sort()).toEqual([
      "gachibowli",
      "kokapet",
      "kondapur",
      "manikonda",
      "narsingi",
    ]);
    expect(body.localities[0]?.centerLat).not.toBeNull();
    expect(body.localities[0]?.centerLng).not.toBeNull();
    expect(body.sports.map((sport) => sport.slug).sort()).toEqual([
      "badminton",
      "box_cricket",
      "pickleball",
    ]);
  });

  it("excludes inactive rows and reflects newly inserted DB cities and sports immediately", async () => {
    const [bengaluru] = await testDb
      .insert(schema.cities)
      .values({
        name: "Bengaluru",
        slug: "bengaluru",
        state: "Karnataka",
        isActive: true,
      })
      .returning({ id: schema.cities.id });

    await testDb.insert(schema.cities).values({
      name: "Inactive City",
      slug: "inactive-city",
      state: "None",
      isActive: false,
    });

    await testDb.insert(schema.serviceableLocalities).values([
      {
        cityId: bengaluru!.id,
        name: "Indiranagar",
        slug: "indiranagar",
        centerPoint: "SRID=4326;POINT(77.6408 12.9784)",
        serviceRadiusMeters: 5000,
        isActive: true,
      },
      {
        cityId: bengaluru!.id,
        name: "Inactive Zone",
        slug: "inactive-zone",
        centerPoint: "SRID=4326;POINT(77.6 12.9)",
        serviceRadiusMeters: 3000,
        isActive: false,
      },
    ]);

    await testDb.insert(schema.sportsCatalog).values([
      {
        slug: "padel",
        displayName: "Padel",
        sportAssetKey: "pickleball",
        fallbackAssetKey: "pickleball",
        isActive: true,
      },
      {
        slug: "squash",
        displayName: "Squash",
        sportAssetKey: "badminton",
        fallbackAssetKey: "badminton",
        isActive: false,
      },
    ]);

    const response = await GET();
    const body = (await response.json()) as {
      cities: Array<{ slug: string }>;
      localities: Array<{ slug: string }>;
      sports: Array<{ slug: string }>;
    };

    expect(body.cities.map((c) => c.slug)).toContain("bengaluru");
    expect(body.cities.map((c) => c.slug)).not.toContain("inactive-city");
    expect(body.localities.map((l) => l.slug)).toContain("indiranagar");
    expect(body.localities.map((l) => l.slug)).not.toContain("inactive-zone");
    expect(body.sports.map((s) => s.slug)).toContain("padel");
    expect(body.sports.map((s) => s.slug)).not.toContain("squash");
  });
});
