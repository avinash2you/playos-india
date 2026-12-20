import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  bookings,
  courts,
  getDb,
  pricingRules,
  sportsCatalog,
  users,
  venues,
} from "@playos/db";
import {
  createErrorEnvelope,
  isValidCalendarDate,
  uuidSchema,
} from "@playos/validators";
import { authorizeVenueRecord, requireApiSession } from "@/lib/auth/rbac";
import {
  buildHourlySlotsFromRules,
  getCurrentIstDateString,
} from "@/lib/availability/slot-matrix";
import type { PricingRuleRecord } from "@/lib/pricing/calculator";
import type { SlotLockCoordinates } from "@/lib/redis/slot-lock";
import { buildSlotLockKey, getActiveSlotHolds } from "@/lib/redis/slot-lock";

export const dynamic = "force-dynamic";

type DeskSlotStatus = "available" | "held" | "confirmed" | "checked_in";

interface DeskGridSlotDTO {
  startTime: string;
  endTime: string;
  pricePaise: number;
  status: DeskSlotStatus;
  bookingId: string | null;
  bookingReference: string | null;
  bookingSource: string | null;
  customerPhone: string | null;
  customerName: string | null;
  checkedInAt: string | null;
  holdUserId: string | null;
}

interface CourtGridDTO {
  courtId: string;
  courtName: string;
  surfaceType: string;
  sportSlug: string;
  sportDisplayName: string;
  slots: DeskGridSlotDTO[];
}

export async function GET(
  request: Request,
  context: { params: { id: string } },
) {
  const auth = await requireApiSession(request, {
    allowedRoles: ["venue_staff", "venue_owner", "admin"],
  });
  if (!auth.ok) {
    return auth.response;
  }

  const parsedVenueId = uuidSchema.safeParse(context.params.id);
  if (!parsedVenueId.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Venue id must be a valid UUID."),
      { status: 400 },
    );
  }

  const url = new URL(request.url);
  const rawDate = url.searchParams.get("date");
  const slotDateIST = rawDate ? rawDate.trim() : getCurrentIstDateString();

  if (!isValidCalendarDate(slotDateIST)) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "Date must be a valid calendar date in YYYY-MM-DD format.",
      ),
      { status: 400 },
    );
  }

  const db = getDb();
  const [venue] = await db
    .select({
      id: venues.id,
      ownerId: venues.ownerId,
      name: venues.name,
      slug: venues.slug,
    })
    .from(venues)
    .where(eq(venues.id, parsedVenueId.data))
    .limit(1);

  if (!venue) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Venue not found."),
      { status: 404 },
    );
  }

  const access = authorizeVenueRecord(auth.session, venue, {
    allowStaff: true,
  });
  if (!access.allowed) {
    return NextResponse.json(createErrorEnvelope(access.code, access.message), {
      status: access.status,
    });
  }

  const venueCourts = await db
    .select({
      courtId: courts.id,
      courtName: courts.name,
      surfaceType: courts.surfaceType,
      sportSlug: sportsCatalog.slug,
      sportDisplayName: sportsCatalog.displayName,
    })
    .from(courts)
    .innerJoin(sportsCatalog, eq(courts.sportId, sportsCatalog.id))
    .where(and(eq(courts.venueId, venue.id), eq(courts.isActive, true)))
    .orderBy(asc(courts.name));

  if (venueCourts.length === 0) {
    return NextResponse.json(
      {
        venue: { id: venue.id, name: venue.name, slug: venue.slug },
        date: slotDateIST,
        courts: [],
      },
      { status: 200 },
    );
  }

  const courtIds = venueCourts.map((c) => c.courtId);

  const ruleRows = await db
    .select({
      id: pricingRules.id,
      courtId: pricingRules.courtId,
      dayOfWeek: pricingRules.dayOfWeek,
      startTime: pricingRules.startTime,
      endTime: pricingRules.endTime,
      pricePaise: pricingRules.pricePaise,
    })
    .from(pricingRules)
    .where(inArray(pricingRules.courtId, courtIds));

  const rulesByCourt = new Map<string, PricingRuleRecord[]>();
  for (const r of ruleRows) {
    const existing = rulesByCourt.get(r.courtId) ?? [];
    existing.push(r);
    rulesByCourt.set(r.courtId, existing);
  }

  const bookingRows = await db
    .select({
      bookingId: bookings.id,
      bookingReference: bookings.bookingReference,
      courtId: bookings.courtId,
      userId: bookings.userId,
      startTime: bookings.startTime,
      endTime: bookings.endTime,
      totalPricePaise: bookings.totalPricePaise,
      status: bookings.status,
      bookingSource: bookings.bookingSource,
      checkedInAt: bookings.checkedInAt,
      expiresAt: bookings.expiresAt,
      customerPhone: users.phone,
      customerName: users.fullName,
    })
    .from(bookings)
    .innerJoin(users, eq(bookings.userId, users.id))
    .where(
      and(
        inArray(bookings.courtId, courtIds),
        eq(bookings.slotDate, slotDateIST),
        notInArray(bookings.status, ["cancelled", "expired"]),
      ),
    );

  const bookingByCourtTime = new Map<string, (typeof bookingRows)[number]>();
  const allLockCoords: SlotLockCoordinates[] = [];

  for (const court of venueCourts) {
    const rules = rulesByCourt.get(court.courtId) ?? [];
    const hourlySlots = buildHourlySlotsFromRules(rules, slotDateIST);
    for (const slot of hourlySlots) {
      allLockCoords.push({
        venueId: venue.id,
        courtId: court.courtId,
        slotDate: slotDateIST,
        startTime: slot.startTime,
      });
    }
  }

  for (const booking of bookingRows) {
    const normalizedStart = String(booking.startTime).slice(0, 5);
    bookingByCourtTime.set(`${booking.courtId}:${normalizedStart}`, booking);
  }

  const activeRedisHolds = await getActiveSlotHolds({ slots: allLockCoords });
  const now = new Date();

  const courtGrids: CourtGridDTO[] = venueCourts.map((court) => {
    const rules = rulesByCourt.get(court.courtId) ?? [];
    const hourlySlots = buildHourlySlotsFromRules(rules, slotDateIST);
    const slotMap = new Map<string, DeskGridSlotDTO>();

    for (const baseSlot of hourlySlots) {
      const booking = bookingByCourtTime.get(
        `${court.courtId}:${baseSlot.startTime}`,
      );
      const lockKey = buildSlotLockKey({
        venueId: venue.id,
        courtId: court.courtId,
        slotDate: slotDateIST,
        startTime: baseSlot.startTime,
      });
      const holdUserId = activeRedisHolds.get(lockKey) ?? null;

      let status: DeskSlotStatus = "available";
      if (booking?.status === "checked_in") {
        status = "checked_in";
      } else if (booking?.status === "confirmed") {
        status = "confirmed";
      } else if (
        holdUserId !== null ||
        (booking?.status === "pending_payment" &&
          (!booking.expiresAt || booking.expiresAt > now))
      ) {
        status = "held";
      }

      slotMap.set(baseSlot.startTime, {
        startTime: baseSlot.startTime,
        endTime: baseSlot.endTime,
        pricePaise: booking ? booking.totalPricePaise : baseSlot.pricePaise,
        status,
        bookingId: booking ? booking.bookingId : null,
        bookingReference: booking ? booking.bookingReference : null,
        bookingSource: booking
          ? booking.bookingSource
          : holdUserId
            ? "online_hold"
            : null,
        customerPhone: booking ? booking.customerPhone : null,
        customerName: booking ? booking.customerName : null,
        checkedInAt: booking?.checkedInAt
          ? booking.checkedInAt.toISOString()
          : null,
        holdUserId: holdUserId ?? (status === "held" ? booking?.userId ?? null : null),
      });
    }

    // Include any confirmed/checked_in/pending booking outside standard hourly pricing slots.
    for (const booking of bookingRows) {
      if (booking.courtId !== court.courtId) {
        continue;
      }
      const normalizedStart = String(booking.startTime).slice(0, 5);
      if (slotMap.has(normalizedStart)) {
        continue;
      }
      let status: DeskSlotStatus = "confirmed";
      if (booking.status === "checked_in") {
        status = "checked_in";
      } else if (booking.status === "pending_payment") {
        if (booking.expiresAt && booking.expiresAt <= now) {
          continue;
        }
        status = "held";
      }
      slotMap.set(normalizedStart, {
        startTime: normalizedStart,
        endTime: String(booking.endTime).slice(0, 5),
        pricePaise: booking.totalPricePaise,
        status,
        bookingId: booking.bookingId,
        bookingReference: booking.bookingReference,
        bookingSource: booking.bookingSource,
        customerPhone: booking.customerPhone,
        customerName: booking.customerName,
        checkedInAt: booking.checkedInAt
          ? booking.checkedInAt.toISOString()
          : null,
        holdUserId: status === "held" ? booking.userId : null,
      });
    }

    const sortedSlots = Array.from(slotMap.values()).sort((a, b) =>
      a.startTime.localeCompare(b.startTime),
    );

    return {
      courtId: court.courtId,
      courtName: court.courtName,
      surfaceType: court.surfaceType,
      sportSlug: court.sportSlug,
      sportDisplayName: court.sportDisplayName,
      slots: sortedSlots,
    };
  });

  return NextResponse.json(
    {
      venue: { id: venue.id, name: venue.name, slug: venue.slug },
      date: slotDateIST,
      courts: courtGrids,
    },
    { status: 200 },
  );
}
