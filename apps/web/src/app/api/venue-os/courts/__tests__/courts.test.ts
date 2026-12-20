import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth/session";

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

import { GET, POST } from "../route";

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

describe("POST /api/venue-os/courts", () => {
  let ownerOneId: string;
  let ownerTwoId: string;
  let staffId: string;
  let venueOneId: string;

  beforeAll(async () => {
    process.env.SESSION_SECRET = "test-session-secret-with-min-32-chars-ok";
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
    const seeded = await schema.seedProdReference(testDb);

    await testDb.insert(schema.sportsCatalog).values({
      slug: "inactive_sport",
      displayName: "Inactive Sport",
      sportAssetKey: "badminton",
      fallbackAssetKey: "badminton",
      isActive: false,
    });

    const [o1] = await testDb
      .insert(schema.users)
      .values({ phone: "+919000000111", fullName: "Owner 1", role: "venue_owner" })
      .returning({ id: schema.users.id });
    ownerOneId = o1!.id;

    const [o2] = await testDb
      .insert(schema.users)
      .values({ phone: "+919000000112", fullName: "Owner 2", role: "venue_owner" })
      .returning({ id: schema.users.id });
    ownerTwoId = o2!.id;

    const [staff] = await testDb
      .insert(schema.users)
      .values({ phone: "+919000000333", fullName: "Staff 1", role: "venue_staff" })
      .returning({ id: schema.users.id });
    staffId = staff!.id;

    const [v1] = await testDb
      .insert(schema.venues)
      .values({
        ownerId: ownerOneId,
        localityId: seeded.localityIds.gachibowli!,
        name: "Owner One Arena",
        slug: "owner-one-arena",
        address: "Plot 10, Gachibowli, Hyderabad",
        location: "SRID=4326;POINT(78.3489 17.4401)",
      })
      .returning({ id: schema.venues.id });
    venueOneId = v1!.id;
  });

  it("allows the venue owner to add courts for active sports in sports_catalog and lists them via GET", async () => {
    const headers = await createAuthHeaders({
      id: ownerOneId,
      phone: "+919000000111",
      role: "venue_owner",
    });

    const response = await POST(
      new Request("http://localhost:3000/api/venue-os/courts", {
        method: "POST",
        headers,
        body: JSON.stringify({
          venueId: venueOneId,
          name: "Court A",
          sportSlug: "badminton",
          surfaceType: "BWF Synthetic Mat",
        }),
      }),
    );

    expect(response.status).toBe(201);
    const json = (await response.json()) as {
      court: {
        id: string;
        venueId: string;
        sportSlug: string;
        sportDisplayName: string;
        name: string;
        surfaceType: string;
        isActive: boolean;
      };
    };

    expect(json.court.venueId).toBe(venueOneId);
    expect(json.court.sportSlug).toBe("badminton");
    expect(json.court.sportDisplayName).toBe("Badminton");
    expect(json.court.name).toBe("Court A");

    const listRes = await GET(
      new Request(`http://localhost:3000/api/venue-os/courts?venueId=${venueOneId}`, {
        headers,
      }),
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { courts: Array<{ name: string }> };
    expect(listJson.courts.map((c) => c.name)).toEqual(["Court A"]);
  });

  it("returns 403 for non-owner venue owners and venue_staff", async () => {
    const otherOwnerHeaders = await createAuthHeaders({
      id: ownerTwoId,
      phone: "+919000000112",
      role: "venue_owner",
    });
    const otherOwnerRes = await POST(
      new Request("http://localhost:3000/api/venue-os/courts", {
        method: "POST",
        headers: otherOwnerHeaders,
        body: JSON.stringify({
          venueId: venueOneId,
          name: "Hijack Court",
          sportSlug: "pickleball",
          surfaceType: "Acrylic",
        }),
      }),
    );
    expect(otherOwnerRes.status).toBe(403);
    const body = (await otherOwnerRes.json()) as { error: { message: string } };
    expect(body.error.message).toContain("Not Venue Owner");

    const staffHeaders = await createAuthHeaders({
      id: staffId,
      phone: "+919000000333",
      role: "venue_staff",
    });
    const staffRes = await POST(
      new Request("http://localhost:3000/api/venue-os/courts", {
        method: "POST",
        headers: staffHeaders,
        body: JSON.stringify({
          venueId: venueOneId,
          name: "Staff Court",
          sportSlug: "badminton",
          surfaceType: "Wooden",
        }),
      }),
    );
    expect(staffRes.status).toBe(403);
  });

  it("returns 400 for unknown or inactive sportSlug", async () => {
    const headers = await createAuthHeaders({
      id: ownerOneId,
      phone: "+919000000111",
      role: "venue_owner",
    });

    const inactiveRes = await POST(
      new Request("http://localhost:3000/api/venue-os/courts", {
        method: "POST",
        headers,
        body: JSON.stringify({
          venueId: venueOneId,
          name: "Inactive Sport Court",
          sportSlug: "inactive_sport",
          surfaceType: "Synthetic",
        }),
      }),
    );
    expect(inactiveRes.status).toBe(400);

    const unknownRes = await POST(
      new Request("http://localhost:3000/api/venue-os/courts", {
        method: "POST",
        headers,
        body: JSON.stringify({
          venueId: venueOneId,
          name: "Unknown Sport Court",
          sportSlug: "chess",
          surfaceType: "Table",
        }),
      }),
    );
    expect(unknownRes.status).toBe(400);
  });
});
