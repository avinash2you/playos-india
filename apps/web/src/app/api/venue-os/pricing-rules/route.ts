import { and, asc, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { courts, getDb, pricingRules, venues } from "@playos/db";
import {
  createErrorEnvelope,
  createPricingRuleInputSchema,
  pricingRuleDtoSchema,
  uuidSchema,
} from "@playos/validators";
import { authorizeVenueRecord, requireApiSession } from "@/lib/auth/rbac";
import {
  doTimeWindowsOverlap,
  normalizeSlotTime,
} from "@/lib/pricing/calculator";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiSession(request, {
    allowedRoles: ["venue_owner", "admin"],
  });
  if (!auth.ok) {
    return auth.response;
  }

  const url = new URL(request.url);
  const courtIdParam = url.searchParams.get("courtId");
  const venueIdParam = url.searchParams.get("venueId");

  const db = getDb();

  if (courtIdParam) {
    const parsedCourtId = uuidSchema.safeParse(courtIdParam);
    if (!parsedCourtId.success) {
      return NextResponse.json(
        createErrorEnvelope("VALIDATION_ERROR", "courtId must be a valid UUID."),
        { status: 400 },
      );
    }

    const [courtRow] = await db
      .select({
        courtId: courts.id,
        venueId: venues.id,
        ownerId: venues.ownerId,
      })
      .from(courts)
      .innerJoin(venues, eq(courts.venueId, venues.id))
      .where(eq(courts.id, parsedCourtId.data))
      .limit(1);

    if (!courtRow) {
      return NextResponse.json(
        createErrorEnvelope("NOT_FOUND", "Court not found."),
        { status: 404 },
      );
    }

    const ownership = authorizeVenueRecord(auth.session, {
      id: courtRow.venueId,
      ownerId: courtRow.ownerId,
    });
    if (!ownership.allowed) {
      return NextResponse.json(
        createErrorEnvelope(ownership.code, ownership.message),
        { status: ownership.status },
      );
    }

    const rows = await db
      .select()
      .from(pricingRules)
      .where(eq(pricingRules.courtId, courtRow.courtId))
      .orderBy(asc(pricingRules.dayOfWeek), asc(pricingRules.startTime));

    return NextResponse.json(
      {
        pricingRules: rows.map((row) =>
          pricingRuleDtoSchema.parse({
            ...row,
            startTime: normalizeSlotTime(row.startTime),
            endTime: normalizeSlotTime(row.endTime),
          }),
        ),
      },
      { status: 200 },
    );
  }

  if (venueIdParam) {
    const parsedVenueId = uuidSchema.safeParse(venueIdParam);
    if (!parsedVenueId.success) {
      return NextResponse.json(
        createErrorEnvelope("VALIDATION_ERROR", "venueId must be a valid UUID."),
        { status: 400 },
      );
    }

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
        createErrorEnvelope(ownership.code, ownership.message),
        { status: ownership.status },
      );
    }

    const venueCourts = await db
      .select({ id: courts.id })
      .from(courts)
      .where(eq(courts.venueId, venue.id));

    if (venueCourts.length === 0) {
      return NextResponse.json({ pricingRules: [] }, { status: 200 });
    }

    const rows = await db
      .select()
      .from(pricingRules)
      .where(
        inArray(
          pricingRules.courtId,
          venueCourts.map((c) => c.id),
        ),
      )
      .orderBy(asc(pricingRules.dayOfWeek), asc(pricingRules.startTime));

    return NextResponse.json(
      {
        pricingRules: rows.map((row) =>
          pricingRuleDtoSchema.parse({
            ...row,
            startTime: normalizeSlotTime(row.startTime),
            endTime: normalizeSlotTime(row.endTime),
          }),
        ),
      },
      { status: 200 },
    );
  }

  return NextResponse.json(
    createErrorEnvelope("VALIDATION_ERROR", "Provide either courtId or venueId."),
    { status: 400 },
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

  const parsed = createPricingRuleInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Invalid pricing rule payload.", {
        issues: parsed.error.flatten().fieldErrors,
      }),
      { status: 400 },
    );
  }

  const input = parsed.data;
  const db = getDb();

  const [courtRow] = await db
    .select({
      courtId: courts.id,
      venueId: venues.id,
      ownerId: venues.ownerId,
    })
    .from(courts)
    .innerJoin(venues, eq(courts.venueId, venues.id))
    .where(eq(courts.id, input.courtId))
    .limit(1);

  if (!courtRow) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Court not found."),
      { status: 404 },
    );
  }

  const ownership = authorizeVenueRecord(auth.session, {
    id: courtRow.venueId,
    ownerId: courtRow.ownerId,
  });
  if (!ownership.allowed) {
    return NextResponse.json(
      createErrorEnvelope(ownership.code, ownership.message),
      { status: ownership.status },
    );
  }

  const existingRules = await db
    .select()
    .from(pricingRules)
    .where(
      and(
        eq(pricingRules.courtId, input.courtId),
        eq(pricingRules.dayOfWeek, input.dayOfWeek),
      ),
    );

  const conflict = existingRules.find((existing) =>
    doTimeWindowsOverlap(
      existing.startTime,
      existing.endTime,
      input.startTime,
      input.endTime,
    ),
  );

  if (conflict) {
    return NextResponse.json(
      createErrorEnvelope(
        "OVERLAPPING_PRICING_RULE",
        "Pricing rule overlaps an existing time window for this court and day.",
        {
          conflictingRule: {
            id: conflict.id,
            courtId: conflict.courtId,
            dayOfWeek: conflict.dayOfWeek,
            startTime: normalizeSlotTime(conflict.startTime),
            endTime: normalizeSlotTime(conflict.endTime),
            pricePaise: conflict.pricePaise,
          },
        },
      ),
      { status: 400 },
    );
  }

  const [inserted] = await db
    .insert(pricingRules)
    .values({
      courtId: input.courtId,
      dayOfWeek: input.dayOfWeek,
      startTime: input.startTime,
      endTime: input.endTime,
      pricePaise: input.pricePaise,
    })
    .returning();

  if (!inserted) {
    return NextResponse.json(
      createErrorEnvelope("INTERNAL_ERROR", "Unable to insert pricing rule."),
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      pricingRule: pricingRuleDtoSchema.parse({
        ...inserted,
        startTime: normalizeSlotTime(inserted.startTime),
        endTime: normalizeSlotTime(inserted.endTime),
      }),
    },
    { status: 201 },
  );
}
