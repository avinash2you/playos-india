import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { closeDb, createDbClient } from "./client";
import { loadEnvFile } from "./env";
import type { DbSchema } from "./client";
import {
  cities,
  ledgerAccounts,
  platformConfigs,
  serviceableLocalities,
  sportsCatalog,
} from "./schema";

export type AnyPlayosDb = PgDatabase<PgQueryResultHKT, DbSchema>;

interface SeedLocalityInput {
  name: string;
  slug: string;
  lat: number;
  lng: number;
  serviceRadiusMeters: number;
}

const INITIAL_LOCALITIES: readonly SeedLocalityInput[] = [
  {
    name: "Gachibowli",
    slug: "gachibowli",
    lat: 17.4401,
    lng: 78.3489,
    serviceRadiusMeters: 5000,
  },
  {
    name: "Kondapur",
    slug: "kondapur",
    lat: 17.4622,
    lng: 78.3568,
    serviceRadiusMeters: 5000,
  },
  {
    name: "Kokapet",
    slug: "kokapet",
    lat: 17.3924,
    lng: 78.3324,
    serviceRadiusMeters: 5000,
  },
  {
    name: "Manikonda",
    slug: "manikonda",
    lat: 17.4021,
    lng: 78.3827,
    serviceRadiusMeters: 5000,
  },
  {
    name: "Narsingi",
    slug: "narsingi",
    lat: 17.3834,
    lng: 78.3536,
    serviceRadiusMeters: 5000,
  },
];

const INITIAL_SPORTS = [
  {
    slug: "badminton",
    displayName: "Badminton",
    sportAssetKey: "badminton",
    fallbackAssetKey: "badminton",
  },
  {
    slug: "pickleball",
    displayName: "Pickleball",
    sportAssetKey: "pickleball",
    fallbackAssetKey: "pickleball",
  },
  {
    slug: "box_cricket",
    displayName: "Box Cricket",
    sportAssetKey: "box_cricket",
    fallbackAssetKey: "box_cricket",
  },
] as const;

const DEFAULT_PLATFORM_CONFIGS: ReadonlyArray<{ key: string; valueJson: unknown }> = [
  { key: "marketplace_commission_bps", valueJson: 800 },
  { key: "default_hold_ttl_seconds", valueJson: 300 },
  { key: "default_cancellation_cutoff_minutes", valueJson: 120 },
];

const PLATFORM_LEDGER_ACCOUNT_TYPES = [
  "gateway_receivable",
  "platform_fee_revenue",
  "customer_refund_payable",
] as const;

export interface ProdReferenceSeedSummary {
  cityId: string;
  localityIds: Record<string, string>;
  sportIds: Record<string, string>;
}

/**
 * Prod-safe, idempotent reference seed.
 * Populates initial launch city, serviceable localities, sports catalog,
 * platform configs, and platform-level ledger accounts. Never inserts fake users or venues.
 */
export async function seedProdReference(
  db: AnyPlayosDb,
): Promise<ProdReferenceSeedSummary> {
  const [city] = await db
    .insert(cities)
    .values({
      name: "Hyderabad",
      slug: "hyderabad",
      state: "Telangana",
      isActive: true,
    })
    .onConflictDoUpdate({
      target: cities.slug,
      set: {
        name: "Hyderabad",
        state: "Telangana",
        isActive: true,
      },
    })
    .returning({ id: cities.id });

  if (!city) {
    throw new Error("Failed to upsert initial city Hyderabad");
  }

  const localityIds: Record<string, string> = {};
  for (const loc of INITIAL_LOCALITIES) {
    const centerPointWkt = `SRID=4326;POINT(${loc.lng} ${loc.lat})`;
    const [upsertedLoc] = await db
      .insert(serviceableLocalities)
      .values({
        cityId: city.id,
        name: loc.name,
        slug: loc.slug,
        centerPoint: centerPointWkt,
        serviceRadiusMeters: loc.serviceRadiusMeters,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: [serviceableLocalities.cityId, serviceableLocalities.slug],
        set: {
          name: loc.name,
          centerPoint: centerPointWkt,
          serviceRadiusMeters: loc.serviceRadiusMeters,
          isActive: true,
        },
      })
      .returning({ id: serviceableLocalities.id });

    if (!upsertedLoc) {
      throw new Error(`Failed to upsert locality ${loc.slug}`);
    }
    localityIds[loc.slug] = upsertedLoc.id;
  }

  const sportIds: Record<string, string> = {};
  for (const sport of INITIAL_SPORTS) {
    const [upsertedSport] = await db
      .insert(sportsCatalog)
      .values({
        slug: sport.slug,
        displayName: sport.displayName,
        sportAssetKey: sport.sportAssetKey,
        fallbackAssetKey: sport.fallbackAssetKey,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: sportsCatalog.slug,
        set: {
          displayName: sport.displayName,
          sportAssetKey: sport.sportAssetKey,
          fallbackAssetKey: sport.fallbackAssetKey,
          isActive: true,
        },
      })
      .returning({ id: sportsCatalog.id });

    if (!upsertedSport) {
      throw new Error(`Failed to upsert sport ${sport.slug}`);
    }
    sportIds[sport.slug] = upsertedSport.id;
  }

  for (const cfg of DEFAULT_PLATFORM_CONFIGS) {
    await db
      .insert(platformConfigs)
      .values({
        key: cfg.key,
        valueJson: cfg.valueJson,
      })
      .onConflictDoUpdate({
        target: platformConfigs.key,
        set: {
          valueJson: cfg.valueJson,
          updatedAt: new Date(),
        },
      });
  }

  for (const accountType of PLATFORM_LEDGER_ACCOUNT_TYPES) {
    await db
      .insert(ledgerAccounts)
      .values({
        venueId: null,
        accountType,
        currency: "INR",
      })
      .onConflictDoNothing();
  }

  const existingCity = await db
    .select({ id: cities.id })
    .from(cities)
    .where(and(eq(cities.slug, "hyderabad"), eq(cities.isActive, true)))
    .limit(1);

  if (!existingCity[0]) {
    throw new Error("Reference seed verification failed: Hyderabad not found");
  }

  return {
    cityId: city.id,
    localityIds,
    sportIds,
  };
}

async function runCli(): Promise<void> {
  loadEnvFile(".env.production");
  const { db } = createDbClient();
  try {
    const summary = await seedProdReference(db);
    console.log(
      `Prod reference seed complete: city=${summary.cityId}, localities=${Object.keys(summary.localityIds).length}, sports=${Object.keys(summary.sportIds).length}`,
    );
  } finally {
    await closeDb();
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("seed-prod-reference.ts");

if (isDirectExecution) {
  runCli().catch((err: unknown) => {
    console.error("Prod reference seed failed:", err);
    process.exit(1);
  });
}
