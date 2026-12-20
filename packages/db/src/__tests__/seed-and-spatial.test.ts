import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ProductionDatabaseGuardError } from "../env";
import * as schema from "../schema";
import { seedDev } from "../seed-dev";
import { seedProdReference } from "../seed-prod-reference";
import { findServiceableLocalityForPoint } from "../spatial";

function prepareCoreSqlForPglite(rawSql: string): string {
  return rawSql
    .replace(/CREATE EXTENSION IF NOT EXISTS postgis;/gi, "-- postgis skipped in PGlite")
    .replace(/GEOMETRY\s*\([^)]+\)/gi, "TEXT")
    .replace(
      /CREATE INDEX IF NOT EXISTS venues_location_gist_idx[\s\S]*?;/gi,
      "-- GIST index skipped in PGlite",
    );
}

describe("seed-prod-reference, seed-dev, and DB-driven spatial validation", () => {
  let pg: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    pg = new PGlite();
    const coreSql = readFileSync(
      path.resolve(__dirname, "../../migrations/0001_core_tables.sql"),
      "utf8",
    );
    const ledgerSql = readFileSync(
      path.resolve(__dirname, "../../migrations/0002_ledger_and_ops.sql"),
      "utf8",
    );
    await pg.exec(prepareCoreSqlForPglite(coreSql));
    await pg.exec(ledgerSql);
    db = drizzle(pg, { schema });
  });

  afterAll(async () => {
    await pg.close();
  });

  beforeEach(async () => {
    await pg.exec(`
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
  });

  it("runs seedProdReference idempotently with zero fake venues or users", async () => {
    await seedProdReference(db);
    await seedProdReference(db);

    const allCities = await db.select().from(schema.cities);
    const allLocalities = await db.select().from(schema.serviceableLocalities);
    const allSports = await db.select().from(schema.sportsCatalog);
    const allConfigs = await db.select().from(schema.platformConfigs);
    const allAccounts = await db.select().from(schema.ledgerAccounts);
    const allVenues = await db.select().from(schema.venues);
    const allUsers = await db.select().from(schema.users);

    expect(allCities).toHaveLength(1);
    expect(allCities[0]?.slug).toBe("hyderabad");
    expect(allLocalities).toHaveLength(5);
    expect(allSports).toHaveLength(3);
    expect(allConfigs).toHaveLength(3);
    expect(allAccounts).toHaveLength(3);
    expect(allVenues).toHaveLength(0);
    expect(allUsers).toHaveLength(0);
  });

  it("aborts seedDev immediately if APP_ENV=production or NODE_ENV=production", async () => {
    await expect(
      seedDev(db, { APP_ENV: "production", NODE_ENV: "development" }),
    ).rejects.toThrow(ProductionDatabaseGuardError);

    await expect(
      seedDev(db, { APP_ENV: "development", NODE_ENV: "production" }),
    ).rejects.toThrow(ProductionDatabaseGuardError);

    const allVenues = await db.select().from(schema.venues);
    expect(allVenues).toHaveLength(0);
  });

  it("runs seedDev idempotently producing exactly 5 venues and 17 courts", async () => {
    const devEnv = { APP_ENV: "development", NODE_ENV: "test" };
    await seedDev(db, devEnv);
    const secondRun = await seedDev(db, devEnv);

    const allVenues = await db.select().from(schema.venues);
    const allCourts = await db.select().from(schema.courts);
    const allRules = await db.select().from(schema.pricingRules);

    expect(secondRun).toEqual({ venueCount: 5, courtCount: 17 });
    expect(allVenues).toHaveLength(5);
    expect(allCourts).toHaveLength(17);
    expect(allRules).toHaveLength(17 * 7);
  });

  it("validates coordinates dynamically against DB serviceable_localities (pan-India expandable)", async () => {
    await seedProdReference(db);

    const gachibowliMatch = await findServiceableLocalityForPoint(db, {
      lat: 17.441,
      lng: 78.349,
    });
    expect(gachibowliMatch?.localitySlug).toBe("gachibowli");
    expect(gachibowliMatch?.citySlug).toBe("hyderabad");

    // Outside seeded Hyderabad corridor before Bengaluru row is added
    const beforeBengaluru = await findServiceableLocalityForPoint(db, {
      lat: 12.9784,
      lng: 77.6408,
    });
    expect(beforeBengaluru).toBeNull();

    // Insert a new city + locality row in DB — zero code changes required
    const [bengaluru] = await db
      .insert(schema.cities)
      .values({
        name: "Bengaluru",
        slug: "bengaluru",
        state: "Karnataka",
        isActive: true,
      })
      .returning({ id: schema.cities.id });

    await db.insert(schema.serviceableLocalities).values({
      cityId: bengaluru!.id,
      name: "Indiranagar",
      slug: "indiranagar",
      centerPoint: "SRID=4326;POINT(77.6408 12.9784)",
      serviceRadiusMeters: 4000,
      isActive: true,
    });

    const afterBengaluru = await findServiceableLocalityForPoint(db, {
      lat: 12.9785,
      lng: 77.641,
    });
    expect(afterBengaluru?.citySlug).toBe("bengaluru");
    expect(afterBengaluru?.localitySlug).toBe("indiranagar");

    // Inactive locality should not match
    await db
      .update(schema.serviceableLocalities)
      .set({ isActive: false })
      .where(eq(schema.serviceableLocalities.slug, "indiranagar"));

    const afterDeactivate = await findServiceableLocalityForPoint(db, {
      lat: 12.9785,
      lng: 77.641,
    });
    expect(afterDeactivate).toBeNull();
  });
});
