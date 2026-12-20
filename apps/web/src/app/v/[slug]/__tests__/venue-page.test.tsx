// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

const notFoundMock = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
}));

vi.mock("@playos/db", async () => {
  const actual = await vi.importActual<typeof DbModule>("@playos/db");
  return {
    ...actual,
    getDb: () => testDb,
  };
});

import BrandedVenuePage, { generateMetadata } from "../page";

describe("Branded Venue Page /v/[slug] SSR & OpenGraph metadata", () => {
  const venueSlug = "smash-arena-gachibowli";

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

  afterEach(() => {
    cleanup();
    notFoundMock.mockClear();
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

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId: owner!.id,
        localityId: seeded.localityIds.gachibowli!,
        name: "Smash Arena Gachibowli",
        slug: venueSlug,
        address: "Plot 14, Financial District Road, Gachibowli",
        location: "SRID=4326;POINT(78.3489 17.4401)",
        isActive: true,
      })
      .returning({ id: schema.venues.id });

    await testDb.insert(schema.courts).values({
      venueId: venue!.id,
      sportId: seeded.sportIds.badminton!,
      name: "Court 1",
      surfaceType: "BWF Synthetic Mat",
      isActive: true,
    });
  });

  it("populates venue-specific WhatsApp OG metadata and /images/og/whatsapp-venue-share.png", async () => {
    const metadata = await generateMetadata({ params: { slug: venueSlug } });

    expect(metadata.title).toContain("Smash Arena Gachibowli");
    expect(metadata.openGraph?.title).toContain("Smash Arena Gachibowli");
    expect(metadata.openGraph?.description).toContain("0% direct booking fee");
    expect(JSON.stringify(metadata.openGraph?.images)).toContain(
      "/images/og/whatsapp-venue-share.png",
    );
    expect(JSON.stringify(metadata)).not.toMatch(/https?:\/\/images\.unsplash/);
  });

  it("renders DB venue hero with local WebP asset and zero external URLs, calling notFound for invalid slugs", async () => {
    const element = await BrandedVenuePage({ params: { slug: venueSlug } });
    const { container } = render(element);

    expect(
      screen.getByRole("heading", { name: "Smash Arena Gachibowli" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Gachibowli, Hyderabad/i)).toBeInTheDocument();
    expect(screen.getByText("0% Direct Booking Fee")).toBeInTheDocument();

    const imgs = container.querySelectorAll("img");
    expect(imgs.length).toBeGreaterThan(0);
    const srcs = Array.from(imgs).map((img) => img.getAttribute("src") ?? "");
    expect(srcs.some((src) => src.includes("venue-badminton-default.webp"))).toBe(
      true,
    );
    for (const src of srcs) {
      expect(src).not.toMatch(/^https?:\/\//);
    }

    await expect(
      BrandedVenuePage({ params: { slug: "non-existent-slug" } }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });
});
