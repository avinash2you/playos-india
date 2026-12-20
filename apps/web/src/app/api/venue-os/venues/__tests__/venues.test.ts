import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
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

import { POST } from "../route";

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

describe("POST /api/venue-os/venues", () => {
  let gachibowliId: string;
  let inactiveLocalityId: string;
  let ownerUserId: string;
  let playerUserId: string;
  let staffUserId: string;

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
    gachibowliId = seeded.localityIds.gachibowli!;

    const [inactiveLoc] = await testDb
      .insert(schema.serviceableLocalities)
      .values({
        cityId: seeded.cityId,
        name: "Inactive Zone",
        slug: "inactive-zone",
        centerPoint: "SRID=4326;POINT(78.4 17.45)",
        serviceRadiusMeters: 5000,
        isActive: false,
      })
      .returning({ id: schema.serviceableLocalities.id });
    inactiveLocalityId = inactiveLoc!.id;

    const [owner] = await testDb
      .insert(schema.users)
      .values({
        phone: "+919000000111",
        fullName: "Owner One",
        role: "venue_owner",
      })
      .returning({ id: schema.users.id });
    ownerUserId = owner!.id;

    const [player] = await testDb
      .insert(schema.users)
      .values({
        phone: "+919000000222",
        fullName: "Player One",
        role: "player",
      })
      .returning({ id: schema.users.id });
    playerUserId = player!.id;

    const [staff] = await testDb
      .insert(schema.users)
      .values({
        phone: "+919000000333",
        fullName: "Staff One",
        role: "venue_staff",
      })
      .returning({ id: schema.users.id });
    staffUserId = staff!.id;
  });

  it("creates a venue, generates unique slug, and provisions venue_payable ledger account in one transaction", async () => {
    const headers = await createAuthHeaders({
      id: ownerUserId,
      phone: "+919000000111",
      role: "venue_owner",
    });

    const firstResponse = await POST(
      new Request("http://localhost:3000/api/venue-os/venues", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Apex Badminton Arena",
          localityId: gachibowliId,
          address: "Plot 22, Financial District, Gachibowli",
          lat: 17.4401,
          lng: 78.3489,
          upiId: "apex@okaxis",
        }),
      }),
    );

    expect(firstResponse.status).toBe(201);
    const firstJson = (await firstResponse.json()) as {
      venue: {
        id: string;
        slug: string;
        localityId: string;
        ownerId: string;
      };
    };

    expect(firstJson.venue.slug).toBe("apex-badminton-arena");
    expect(firstJson.venue.ownerId).toBe(ownerUserId);

    const accounts = await testDb
      .select()
      .from(schema.ledgerAccounts)
      .where(
        and(
          eq(schema.ledgerAccounts.venueId, firstJson.venue.id),
          eq(schema.ledgerAccounts.accountType, "venue_payable"),
        ),
      );
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.currency).toBe("INR");

    const duplicateNameResponse = await POST(
      new Request("http://localhost:3000/api/venue-os/venues", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Apex Badminton Arena",
          localityId: gachibowliId,
          address: "Plot 23, Financial District, Gachibowli",
          lat: 17.441,
          lng: 78.349,
          upiId: "apex2@okaxis",
        }),
      }),
    );

    expect(duplicateNameResponse.status).toBe(201);
    const dupJson = (await duplicateNameResponse.json()) as {
      venue: { slug: string };
    };
    expect(dupJson.venue.slug).toBe("apex-badminton-arena-2");
  });

  it("rejects reserved slugs with 400 and writes zero DB rows", async () => {
    const headers = await createAuthHeaders({
      id: ownerUserId,
      phone: "+919000000111",
      role: "venue_owner",
    });

    for (const reserved of ["admin", "api", "dashboard", "login", "v"]) {
      const response = await POST(
        new Request("http://localhost:3000/api/venue-os/venues", {
          method: "POST",
          headers,
          body: JSON.stringify({
            name: "Some Arena",
            slug: reserved,
            localityId: gachibowliId,
            address: "Plot 22, Gachibowli, Hyderabad",
            lat: 17.4401,
            lng: 78.3489,
          }),
        }),
      );
      expect(response.status).toBe(400);
    }

    const venueRows = await testDb.select().from(schema.venues);
    expect(venueRows).toHaveLength(0);
  });

  it("rejects inactive or unknown localityId and out-of-bounds coordinates with 400", async () => {
    const headers = await createAuthHeaders({
      id: ownerUserId,
      phone: "+919000000111",
      role: "venue_owner",
    });

    const inactiveRes = await POST(
      new Request("http://localhost:3000/api/venue-os/venues", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Inactive Zone Arena",
          localityId: inactiveLocalityId,
          address: "Plot 1, Inactive Zone, Hyderabad",
          lat: 17.45,
          lng: 78.4,
        }),
      }),
    );
    expect(inactiveRes.status).toBe(400);

    const outOfBoundsRes = await POST(
      new Request("http://localhost:3000/api/venue-os/venues", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Out of Bounds Arena",
          localityId: gachibowliId,
          address: "Remote Coordinates, Far Outside West Hyderabad",
          lat: 12.9716,
          lng: 77.5946,
        }),
      }),
    );
    expect(outOfBoundsRes.status).toBe(400);
  });

  it("returns 401 for unauthenticated requests and 403 for player or venue_staff", async () => {
    const unauthRes = await POST(
      new Request("http://localhost:3000/api/venue-os/venues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Unauth Arena",
          localityId: gachibowliId,
          address: "Plot 1, Gachibowli",
          lat: 17.4401,
          lng: 78.3489,
        }),
      }),
    );
    expect(unauthRes.status).toBe(401);

    const playerHeaders = await createAuthHeaders({
      id: playerUserId,
      phone: "+919000000222",
      role: "player",
    });
    const playerRes = await POST(
      new Request("http://localhost:3000/api/venue-os/venues", {
        method: "POST",
        headers: playerHeaders,
        body: JSON.stringify({
          name: "Player Arena",
          localityId: gachibowliId,
          address: "Plot 1, Gachibowli",
          lat: 17.4401,
          lng: 78.3489,
        }),
      }),
    );
    expect(playerRes.status).toBe(403);

    const staffHeaders = await createAuthHeaders({
      id: staffUserId,
      phone: "+919000000333",
      role: "venue_staff",
    });
    const staffRes = await POST(
      new Request("http://localhost:3000/api/venue-os/venues", {
        method: "POST",
        headers: staffHeaders,
        body: JSON.stringify({
          name: "Staff Arena",
          localityId: gachibowliId,
          address: "Plot 1, Gachibowli",
          lat: 17.4401,
          lng: 78.3489,
        }),
      }),
    );
    expect(staffRes.status).toBe(403);
  });
});
