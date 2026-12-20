import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { courts, getDb, sportsCatalog, venues } from "@playos/db";
import {
  courtDtoSchema,
  createCourtInputSchema,
  createErrorEnvelope,
  uuidSchema,
} from "@playos/validators";
import { authorizeVenueRecord, requireApiSession } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiSession(request, {
    allowedRoles: ["venue_owner", "admin"],
  });
  if (!auth.ok) {
    return auth.response;
  }

  const url = new URL(request.url);
  const venueIdParam = url.searchParams.get("venueId");
  const parsedVenueId = uuidSchema.safeParse(venueIdParam);
  if (!parsedVenueId.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Query parameter venueId must be a valid UUID."),
      { status: 400 },
    );
  }

  const db = getDb();
  const [venue] = await db
    .select({ id: venues.id, ownerId: venues.ownerId })
    .from(venues)
    .where(eq(venues.id, parsedVenueId.data))
    .limit(1);

  if (!venue) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Venue not found."),
      { status: 404 },
    );
  }

  const ownership = authorizeVenueRecord(auth.session, venue);
  if (!ownership.allowed) {
    return NextResponse.json(
      createErrorEnvelope(ownership.code, "Not Venue Owner"),
      { status: ownership.status },
    );
  }

  const rows = await db
    .select({
      id: courts.id,
      venueId: courts.venueId,
      sportId: courts.sportId,
      sportSlug: sportsCatalog.slug,
      sportDisplayName: sportsCatalog.displayName,
      name: courts.name,
      surfaceType: courts.surfaceType,
      isActive: courts.isActive,
    })
    .from(courts)
    .innerJoin(sportsCatalog, eq(courts.sportId, sportsCatalog.id))
    .where(eq(courts.venueId, venue.id))
    .orderBy(asc(courts.name));

  return NextResponse.json(
    { courts: rows.map((row) => courtDtoSchema.parse(row)) },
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

  const parsed = createCourtInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Invalid court creation payload.", {
        issues: parsed.error.flatten().fieldErrors,
      }),
      { status: 400 },
    );
  }

  const input = parsed.data;
  const db = getDb();

  const [venue] = await db
    .select({
      id: venues.id,
      ownerId: venues.ownerId,
      isActive: venues.isActive,
    })
    .from(venues)
    .where(eq(venues.id, input.venueId))
    .limit(1);

  if (!venue) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Venue not found."),
      { status: 404 },
    );
  }

  const ownership = authorizeVenueRecord(auth.session, venue);
  if (!ownership.allowed) {
    return NextResponse.json(
      createErrorEnvelope(ownership.code, "Not Venue Owner"),
      { status: ownership.status },
    );
  }

  const [sport] = await db
    .select({
      id: sportsCatalog.id,
      slug: sportsCatalog.slug,
      displayName: sportsCatalog.displayName,
    })
    .from(sportsCatalog)
    .where(
      and(
        eq(sportsCatalog.slug, input.sportSlug),
        eq(sportsCatalog.isActive, true),
      ),
    )
    .limit(1);

  if (!sport) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "Sport slug does not exist or is inactive in sports_catalog.",
      ),
      { status: 400 },
    );
  }

  const [inserted] = await db
    .insert(courts)
    .values({
      venueId: venue.id,
      sportId: sport.id,
      name: input.name,
      surfaceType: input.surfaceType,
      isActive: true,
    })
    .returning({
      id: courts.id,
      venueId: courts.venueId,
      sportId: courts.sportId,
      name: courts.name,
      surfaceType: courts.surfaceType,
      isActive: courts.isActive,
    });

  if (!inserted) {
    return NextResponse.json(
      createErrorEnvelope("INTERNAL_ERROR", "Unable to create court."),
      { status: 500 },
    );
  }

  const court = courtDtoSchema.parse({
    ...inserted,
    sportSlug: sport.slug,
    sportDisplayName: sport.displayName,
  });

  return NextResponse.json({ court }, { status: 201 });
}
