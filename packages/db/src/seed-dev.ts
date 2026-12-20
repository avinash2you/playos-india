import { eq } from "drizzle-orm";
import { closeDb, createDbClient } from "./client";
import { assertNonProductionDatabase, loadEnvFile } from "./env";
import {
  courts,
  ledgerAccounts,
  pricingRules,
  users,
  venues,
} from "./schema";
import { type AnyPlayosDb, seedProdReference } from "./seed-prod-reference";

interface DevVenueSpec {
  slug: string;
  name: string;
  localitySlug: string;
  address: string;
  lat: number;
  lng: number;
  sportSlug: string;
  courtCount: number;
  courtPrefix: string;
  surfaceType: string;
  pricePaise: number;
}

const DEV_VENUES: readonly DevVenueSpec[] = [
  {
    slug: "gachibowli-smash-arena",
    name: "Gachibowli Smash Arena",
    localitySlug: "gachibowli",
    address: "Plot 14, Financial District Road, Gachibowli, Hyderabad",
    lat: 17.4401,
    lng: 78.3489,
    sportSlug: "badminton",
    courtCount: 4,
    courtPrefix: "Court",
    surfaceType: "BWF Synthetic Mat",
    pricePaise: 45000,
  },
  {
    slug: "kondapur-dinks-volleys",
    name: "Kondapur Dinks & Volleys",
    localitySlug: "kondapur",
    address: "Survey 42, Botanical Garden Road, Kondapur, Hyderabad",
    lat: 17.4622,
    lng: 78.3568,
    sportSlug: "pickleball",
    courtCount: 3,
    courtPrefix: "Court",
    surfaceType: "Cushioned Acrylic",
    pricePaise: 60000,
  },
  {
    slug: "kokapet-turf-box-arena",
    name: "Kokapet Turf & Box Arena",
    localitySlug: "kokapet",
    address: "Golden Mile Road, Kokapet, Hyderabad",
    lat: 17.3924,
    lng: 78.3324,
    sportSlug: "box_cricket",
    courtCount: 2,
    courtPrefix: "Turf",
    surfaceType: "FIFA Monofilament Turf",
    pricePaise: 120000,
  },
  {
    slug: "manikonda-sports-hub",
    name: "Manikonda Sports Hub",
    localitySlug: "manikonda",
    address: "Lanco Hills Main Road, Manikonda, Hyderabad",
    lat: 17.4021,
    lng: 78.3827,
    sportSlug: "badminton",
    courtCount: 6,
    courtPrefix: "Court",
    surfaceType: "Teak Sprung Wood",
    pricePaise: 50000,
  },
  {
    slug: "narsingi-strike-turf",
    name: "Narsingi Strike Turf",
    localitySlug: "narsingi",
    address: "ORR Service Road, Narsingi, Hyderabad",
    lat: 17.3834,
    lng: 78.3536,
    sportSlug: "box_cricket",
    courtCount: 2,
    courtPrefix: "Turf",
    surfaceType: "Dual-Tone Cricket Turf",
    pricePaise: 110000,
  },
];

export interface DevSeedSummary {
  venueCount: number;
  courtCount: number;
}

/**
 * Dev-only idempotent sample data seed for West Hyderabad pilot venues (5 venues, 17 courts).
 * Always aborts immediately via `assertNonProductionDatabase()` if pointed at production.
 */
export async function seedDev(
  db: AnyPlayosDb,
  rawEnv: NodeJS.ProcessEnv = process.env,
): Promise<DevSeedSummary> {
  assertNonProductionDatabase(rawEnv);

  const ref = await seedProdReference(db);

  const [owner] = await db
    .insert(users)
    .values({
      phone: "+919000000101",
      fullName: "Dev Venue Owner",
      role: "venue_owner",
    })
    .onConflictDoUpdate({
      target: users.phone,
      set: {
        fullName: "Dev Venue Owner",
        role: "venue_owner",
        updatedAt: new Date(),
      },
    })
    .returning({ id: users.id });

  if (!owner) {
    throw new Error("Failed to upsert dev venue owner");
  }

  await db
    .insert(users)
    .values({
      phone: "+919876543210",
      fullName: "Dev Sample Player",
      role: "player",
    })
    .onConflictDoUpdate({
      target: users.phone,
      set: {
        fullName: "Dev Sample Player",
        role: "player",
        updatedAt: new Date(),
      },
    });

  let totalCourts = 0;

  for (const spec of DEV_VENUES) {
    const localityId = ref.localityIds[spec.localitySlug];
    const sportId = ref.sportIds[spec.sportSlug];
    if (!localityId || !sportId) {
      throw new Error(
        `Missing reference ID for locality=${spec.localitySlug} or sport=${spec.sportSlug}`,
      );
    }

    const [venue] = await db
      .insert(venues)
      .values({
        ownerId: owner.id,
        localityId,
        name: spec.name,
        slug: spec.slug,
        address: spec.address,
        location: `SRID=4326;POINT(${spec.lng} ${spec.lat})`,
        upiId: `${spec.slug}@okaxis`,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: venues.slug,
        set: {
          name: spec.name,
          localityId,
          address: spec.address,
          location: `SRID=4326;POINT(${spec.lng} ${spec.lat})`,
          isActive: true,
        },
      })
      .returning({ id: venues.id });

    if (!venue) {
      throw new Error(`Failed to upsert dev venue ${spec.slug}`);
    }

    await db
      .insert(ledgerAccounts)
      .values({
        venueId: venue.id,
        accountType: "venue_payable",
        currency: "INR",
      })
      .onConflictDoNothing();

    const existingCourts = await db
      .select({ id: courts.id, name: courts.name })
      .from(courts)
      .where(eq(courts.venueId, venue.id));

    const courtByName = new Map(existingCourts.map((c) => [c.name, c.id]));

    for (let i = 1; i <= spec.courtCount; i += 1) {
      const courtName = `${spec.courtPrefix} ${i}`;
      let courtId = courtByName.get(courtName);

      if (!courtId) {
        const [insertedCourt] = await db
          .insert(courts)
          .values({
            venueId: venue.id,
            sportId,
            name: courtName,
            surfaceType: spec.surfaceType,
            isActive: true,
          })
          .returning({ id: courts.id });

        if (!insertedCourt) {
          throw new Error(`Failed to insert court ${courtName} for ${spec.slug}`);
        }
        courtId = insertedCourt.id;
      }

      totalCourts += 1;

      const existingRules = await db
        .select({ id: pricingRules.id })
        .from(pricingRules)
        .where(eq(pricingRules.courtId, courtId));

      if (existingRules.length === 0) {
        const rulesToInsert = Array.from({ length: 7 }, (_, dayOfWeek) => ({
          courtId,
          dayOfWeek,
          startTime: "06:00",
          endTime: "23:00",
          pricePaise: spec.pricePaise,
        }));
        await db.insert(pricingRules).values(rulesToInsert);
      }
    }
  }

  return {
    venueCount: DEV_VENUES.length,
    courtCount: totalCourts,
  };
}

async function runCli(): Promise<void> {
  loadEnvFile(".env.development");
  assertNonProductionDatabase();

  const { db } = createDbClient();
  try {
    const summary = await seedDev(db);
    console.log(
      `Dev seed complete: venues=${summary.venueCount}, courts=${summary.courtCount}`,
    );
  } finally {
    await closeDb();
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("seed-dev.ts");

if (isDirectExecution) {
  runCli().catch((err: unknown) => {
    console.error("Dev seed failed:", err);
    process.exit(1);
  });
}
