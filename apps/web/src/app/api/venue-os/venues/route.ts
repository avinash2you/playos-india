import { and, asc, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  cities,
  getDb,
  haversineDistanceMeters,
  isPointInPolygon,
  ledgerAccounts,
  parseWktPoint,
  parseWktPolygon,
  serviceableLocalities,
  venues,
} from "@playos/db";
import {
  createErrorEnvelope,
  createVenueInputSchema,
  venueDtoSchema,
  type VenueDTO,
} from "@playos/validators";
import { requireApiSession } from "@/lib/auth/rbac";
import {
  ReservedVenueSlugError,
  generateUniqueVenueSlug,
} from "@/lib/venues/slug";

export const dynamic = "force-dynamic";

function toVenueDto(row: {
  id: string;
  ownerId: string;
  localityId: string;
  name: string;
  slug: string;
  address: string;
  location: string;
  upiId: string | null;
  cancellationCutoffMinutes: number | null;
  isActive: boolean;
  latFallback?: number | null;
  lngFallback?: number | null;
}): VenueDTO {
  const parsedPoint = parseWktPoint(row.location);
  return venueDtoSchema.parse({
    id: row.id,
    ownerId: row.ownerId,
    localityId: row.localityId,
    name: row.name,
    slug: row.slug,
    address: row.address,
    lat: parsedPoint?.lat ?? row.latFallback ?? null,
    lng: parsedPoint?.lng ?? row.lngFallback ?? null,
    upiId: row.upiId,
    cancellationCutoffMinutes: row.cancellationCutoffMinutes,
    isActive: row.isActive,
  });
}

async function isCoordinateWithinLocality(options: {
  db: ReturnType<typeof getDb>;
  locality: {
    id: string;
    centerPoint: string;
    boundaryPolygon: string | null;
    serviceRadiusMeters: number;
  };
  lat: number;
  lng: number;
}): Promise<boolean> {
  const center = parseWktPoint(options.locality.centerPoint);
  if (center) {
    const polygonRing = options.locality.boundaryPolygon
      ? parseWktPolygon(options.locality.boundaryPolygon)
      : null;
    const insidePolygon = polygonRing
      ? isPointInPolygon({ lat: options.lat, lng: options.lng }, polygonRing)
      : false;
    const distanceMeters = haversineDistanceMeters(
      { lat: options.lat, lng: options.lng },
      center,
    );
    return insidePolygon || distanceMeters <= options.locality.serviceRadiusMeters;
  }

  // Fallback for live PostgreSQL + PostGIS returning binary EWKB geometries.
  const rows = await options.db
    .select({
      matched: sql<boolean>`(
        (
          ${serviceableLocalities.boundaryPolygon} IS NOT NULL
          AND ST_Contains(
            ${serviceableLocalities.boundaryPolygon},
            ST_SetSRID(ST_MakePoint(${options.lng}, ${options.lat}), 4326)
          )
        )
        OR ST_DWithin(
          ${serviceableLocalities.centerPoint}::geography,
          ST_SetSRID(ST_MakePoint(${options.lng}, ${options.lat}), 4326)::geography,
          ${serviceableLocalities.serviceRadiusMeters}
        )
      )`,
    })
    .from(serviceableLocalities)
    .where(eq(serviceableLocalities.id, options.locality.id))
    .limit(1);

  return Boolean(rows[0]?.matched);
}

export async function GET(request: Request) {
  const auth = await requireApiSession(request, {
    allowedRoles: ["venue_owner", "admin"],
  });
  if (!auth.ok) {
    return auth.response;
  }

  const db = getDb();
  const baseQuery = db
    .select({
      id: venues.id,
      ownerId: venues.ownerId,
      localityId: venues.localityId,
      name: venues.name,
      slug: venues.slug,
      address: venues.address,
      location: venues.location,
      upiId: venues.upiId,
      cancellationCutoffMinutes: venues.cancellationCutoffMinutes,
      isActive: venues.isActive,
    })
    .from(venues);

  const rows =
    auth.session.role === "admin"
      ? await baseQuery.orderBy(asc(venues.name))
      : await baseQuery
          .where(eq(venues.ownerId, auth.session.userId))
          .orderBy(asc(venues.name));

  return NextResponse.json(
    { venues: rows.map((row) => toVenueDto(row)) },
    { status: 200 },
  );
}

export async function POST(request: Request) {
  const auth = await requireApiSession(request, {
    allowedRoles: ["venue_owner", "admin"],
  });
  if (!auth.ok) {
    return auth.response;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Request body must be valid JSON."),
      { status: 400 },
    );
  }

  const parsed = createVenueInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "Invalid venue onboarding payload.",
        { issues: parsed.error.flatten().fieldErrors },
      ),
      { status: 400 },
    );
  }

  const input = parsed.data;
  const db = getDb();

  const [locality] = await db
    .select({
      id: serviceableLocalities.id,
      cityId: serviceableLocalities.cityId,
      centerPoint: serviceableLocalities.centerPoint,
      boundaryPolygon: serviceableLocalities.boundaryPolygon,
      serviceRadiusMeters: serviceableLocalities.serviceRadiusMeters,
    })
    .from(serviceableLocalities)
    .innerJoin(cities, eq(serviceableLocalities.cityId, cities.id))
    .where(
      and(
        eq(serviceableLocalities.id, input.localityId),
        eq(serviceableLocalities.isActive, true),
        eq(cities.isActive, true),
      ),
    )
    .limit(1);

  if (!locality) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "Selected locality does not exist or is inactive.",
      ),
      { status: 400 },
    );
  }

  const insideLocality = await isCoordinateWithinLocality({
    db,
    locality,
    lat: input.lat,
    lng: input.lng,
  });

  if (!insideLocality) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "Venue coordinates fall outside the selected serviceable locality.",
      ),
      { status: 400 },
    );
  }

  let slug: string;
  try {
    slug = await generateUniqueVenueSlug({
      name: input.name,
      desiredSlug: input.slug,
      slugExists: async (candidate) => {
        const existing = await db
          .select({ id: venues.id })
          .from(venues)
          .where(eq(venues.slug, candidate))
          .limit(1);
        return existing.length > 0;
      },
    });
  } catch (error) {
    if (error instanceof ReservedVenueSlugError) {
      return NextResponse.json(
        createErrorEnvelope("VALIDATION_ERROR", error.message),
        { status: 400 },
      );
    }
    throw error;
  }

  const createdVenue = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(venues)
      .values({
        ownerId: auth.session.userId,
        localityId: locality.id,
        name: input.name,
        slug,
        address: input.address,
        location: `SRID=4326;POINT(${input.lng} ${input.lat})`,
        upiId: input.upiId ?? null,
        bankAccountNumber: input.bankAccountNumber ?? null,
        bankIfsc: input.bankIfsc ?? null,
        cancellationCutoffMinutes: input.cancellationCutoffMinutes ?? null,
        isActive: true,
      })
      .returning({
        id: venues.id,
        ownerId: venues.ownerId,
        localityId: venues.localityId,
        name: venues.name,
        slug: venues.slug,
        address: venues.address,
        location: venues.location,
        upiId: venues.upiId,
        cancellationCutoffMinutes: venues.cancellationCutoffMinutes,
        isActive: venues.isActive,
      });

    if (!inserted) {
      throw new Error("Failed to insert venue row.");
    }

    await tx.insert(ledgerAccounts).values({
      venueId: inserted.id,
      accountType: "venue_payable",
      currency: "INR",
    });

    return inserted;
  });

  return NextResponse.json(
    {
      venue: toVenueDto({
        ...createdVenue,
        latFallback: input.lat,
        lngFallback: input.lng,
      }),
    },
    { status: 201 },
  );
}
