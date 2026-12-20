import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Adapts PostGIS-specific DDL statements from `0001_core_tables.sql` when running
 * inside embedded PGlite (which does not bundle the PostGIS C extension) so that
 * all PostgreSQL constraints, foreign keys, CHECK constraints, and the partial
 * unique index `unique_active_court_slot` run against real PostgreSQL.
 */
function prepareMigrationSqlForPglite(rawSql: string): string {
  return rawSql
    .replace(/CREATE EXTENSION IF NOT EXISTS postgis;/gi, "-- postgis skipped in PGlite")
    .replace(/GEOMETRY\s*\([^)]+\)/gi, "TEXT")
    .replace(
      /CREATE INDEX IF NOT EXISTS venues_location_gist_idx[\s\S]*?;/gi,
      "-- GIST index skipped in PGlite",
    );
}

describe("0001_core_tables.sql booking uniqueness & integrity", () => {
  let pg: PGlite;
  let courtId: string;
  let user1Id: string;
  let user2Id: string;

  beforeAll(async () => {
    pg = new PGlite();
    const migrationPath = path.resolve(
      __dirname,
      "../../migrations/0001_core_tables.sql",
    );
    const migrationSql = readFileSync(migrationPath, "utf8");
    await pg.exec(prepareMigrationSqlForPglite(migrationSql));
  });

  afterAll(async () => {
    await pg.close();
  });

  beforeEach(async () => {
    await pg.exec(`
      TRUNCATE TABLE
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

    const cityRes = await pg.query<{ id: string }>(`
      INSERT INTO cities (name, slug, state)
      VALUES ('Hyderabad', 'hyderabad', 'Telangana')
      RETURNING id;
    `);
    const cityId = cityRes.rows[0]!.id;

    const locRes = await pg.query<{ id: string }>(
      `
      INSERT INTO serviceable_localities (city_id, name, slug, center_point, service_radius_meters)
      VALUES ($1, 'Gachibowli', 'gachibowli', 'POINT(78.3489 17.4401)', 5000)
      RETURNING id;
      `,
      [cityId],
    );
    const localityId = locRes.rows[0]!.id;

    const sportRes = await pg.query<{ id: string }>(`
      INSERT INTO sports_catalog (slug, display_name, sport_asset_key, fallback_asset_key)
      VALUES ('badminton', 'Badminton', 'badminton', 'badminton')
      RETURNING id;
    `);
    const sportId = sportRes.rows[0]!.id;

    const ownerRes = await pg.query<{ id: string }>(`
      INSERT INTO users (phone, full_name, role)
      VALUES ('+919000000001', 'Owner One', 'venue_owner')
      RETURNING id;
    `);
    const ownerId = ownerRes.rows[0]!.id;

    const u1Res = await pg.query<{ id: string }>(`
      INSERT INTO users (phone, full_name, role)
      VALUES ('+919876543210', 'Player One', 'player')
      RETURNING id;
    `);
    user1Id = u1Res.rows[0]!.id;

    const u2Res = await pg.query<{ id: string }>(`
      INSERT INTO users (phone, full_name, role)
      VALUES ('+919876543211', 'Player Two', 'player')
      RETURNING id;
    `);
    user2Id = u2Res.rows[0]!.id;

    const venueRes = await pg.query<{ id: string }>(
      `
      INSERT INTO venues (owner_id, locality_id, name, slug, address, location)
      VALUES ($1, $2, 'Gachibowli Smash Arena', 'gachibowli-smash-arena', 'Plot 12, Gachibowli', 'POINT(78.3489 17.4401)')
      RETURNING id;
      `,
      [ownerId, localityId],
    );
    const venueId = venueRes.rows[0]!.id;

    const courtRes = await pg.query<{ id: string }>(
      `
      INSERT INTO courts (venue_id, sport_id, name, surface_type)
      VALUES ($1, $2, 'Court 1', 'Synthetic Mat')
      RETURNING id;
      `,
      [venueId, sportId],
    );
    courtId = courtRes.rows[0]!.id;
  });

  it("rejects two active bookings for the same (court_id, slot_date, start_time) with SQLSTATE 23505", async () => {
    await pg.query(
      `
      INSERT INTO bookings (
        booking_reference, court_id, user_id, slot_date, start_time, end_time,
        base_price_paise, platform_fee_paise, total_price_paise, status, booking_source
      )
      VALUES ('PLY-0001', $1, $2, '2026-12-21', '18:00', '19:00', 45000, 0, 45000, 'pending_payment', 'direct_link');
      `,
      [courtId, user1Id],
    );

    let caughtCode: string | undefined;
    try {
      await pg.query(
        `
        INSERT INTO bookings (
          booking_reference, court_id, user_id, slot_date, start_time, end_time,
          base_price_paise, platform_fee_paise, total_price_paise, status, booking_source
        )
        VALUES ('PLY-0002', $1, $2, '2026-12-21', '18:00', '19:00', 45000, 0, 45000, 'confirmed', 'direct_link');
        `,
        [courtId, user2Id],
      );
    } catch (err) {
      caughtCode = (err as { code?: string }).code;
    }

    expect(caughtCode).toBe("23505");
  });

  it("allows re-booking a slot when the previous booking is cancelled or expired", async () => {
    await pg.query(
      `
      INSERT INTO bookings (
        booking_reference, court_id, user_id, slot_date, start_time, end_time,
        base_price_paise, platform_fee_paise, total_price_paise, status, booking_source
      )
      VALUES ('PLY-0003', $1, $2, '2026-12-21', '19:00', '20:00', 45000, 0, 45000, 'cancelled', 'direct_link');
      `,
      [courtId, user1Id],
    );

    await pg.query(
      `
      INSERT INTO bookings (
        booking_reference, court_id, user_id, slot_date, start_time, end_time,
        base_price_paise, platform_fee_paise, total_price_paise, status, booking_source
      )
      VALUES ('PLY-0004', $1, $2, '2026-12-21', '19:00', '20:00', 45000, 0, 45000, 'expired', 'direct_link');
      `,
      [courtId, user2Id],
    );

    const activeRes = await pg.query<{ booking_reference: string }>(
      `
      INSERT INTO bookings (
        booking_reference, court_id, user_id, slot_date, start_time, end_time,
        base_price_paise, platform_fee_paise, total_price_paise, status, booking_source
      )
      VALUES ('PLY-0005', $1, $2, '2026-12-21', '19:00', '20:00', 45000, 0, 45000, 'confirmed', 'direct_link')
      RETURNING booking_reference;
      `,
      [courtId, user1Id],
    );

    expect(activeRes.rows[0]?.booking_reference).toBe("PLY-0005");
  });

  it("enforces foreign-key integrity and positive pricing_rules price_paise CHECK constraint", async () => {
    let fkErrorCode: string | undefined;
    try {
      await pg.query(
        `
        INSERT INTO bookings (
          booking_reference, court_id, user_id, slot_date, start_time, end_time,
          base_price_paise, platform_fee_paise, total_price_paise, status, booking_source
        )
        VALUES ('PLY-BADFK', '00000000-0000-0000-0000-000000000000', $1, '2026-12-21', '20:00', '21:00', 45000, 0, 45000, 'confirmed', 'direct_link');
        `,
        [user1Id],
      );
    } catch (err) {
      fkErrorCode = (err as { code?: string }).code;
    }
    expect(fkErrorCode).toBe("23503");

    let checkErrorCode: string | undefined;
    try {
      await pg.query(
        `
        INSERT INTO pricing_rules (court_id, day_of_week, start_time, end_time, price_paise)
        VALUES ($1, 1, '06:00', '16:00', 0);
        `,
        [courtId],
      );
    } catch (err) {
      checkErrorCode = (err as { code?: string }).code;
    }
    expect(checkErrorCode).toBe("23514");
  });
});
