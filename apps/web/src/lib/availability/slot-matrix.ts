import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import {
  bookings,
  cities,
  courts,
  type DbClient,
  pricingRules,
  serviceableLocalities,
  sportsCatalog,
  venues,
  type AnyPlayosDb,
} from "@playos/db";
import { isValidCalendarDate } from "@playos/validators";
import {
  formatMinutesToTime,
  parseTimeToMinutes,
  resolveSlotPricePaise,
  type PricingRuleRecord,
} from "@/lib/pricing/calculator";
import { type SlotLockRedisClient } from "@/lib/redis/client";
import { buildSlotLockKey, getActiveSlotHolds } from "@/lib/redis/slot-lock";

export type PublicSlotStatus = "available" | "held" | "booked";

export interface PublicVenueSummary {
  id: string;
  name: string;
  slug: string;
  address: string;
  localityName: string;
  localitySlug: string;
  cityName: string;
  citySlug: string;
  cancellationCutoffMinutes: number | null;
}

export interface PublicCourtSummary {
  id: string;
  venueId: string;
  name: string;
  surfaceType: string;
  sportId: string;
  sportSlug: string;
  sportDisplayName: string;
  sportAssetKey: string;
  fallbackAssetKey: string;
}

export interface PublicSlotDTO {
  startTime: string;
  endTime: string;
  pricePaise: number;
  status: PublicSlotStatus;
}

export interface PublicCourtWithSlots extends PublicCourtSummary {
  slots: PublicSlotDTO[];
}

export class InvalidSlotDateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSlotDateError";
  }
}

/**
 * Returns the current `YYYY-MM-DD` calendar date in `Asia/Kolkata` (IST, UTC+05:30).
 */
export function getCurrentIstDateString(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Validates that `dateStr` is a valid calendar date and is NOT in the past relative to IST today.
 */
export function assertValidFutureOrTodayIstDate(
  dateStr: string,
  now: Date = new Date(),
): string {
  const trimmed = dateStr.trim();
  if (!isValidCalendarDate(trimmed)) {
    throw new InvalidSlotDateError(
      "Date must be a valid calendar date in YYYY-MM-DD format.",
    );
  }
  const todayIst = getCurrentIstDateString(now);
  if (trimmed < todayIst) {
    throw new InvalidSlotDateError(
      `Date ${trimmed} is in the past (current IST date is ${todayIst}).`,
    );
  }
  return trimmed;
}

/**
 * Builds the sorted list of active 60-minute operating slots strictly from DB pricing rules
 * for the court's IST day of week.
 */
export function buildHourlySlotsFromRules(
  courtRules: readonly PricingRuleRecord[],
  slotDateIST: string,
): Array<{ startTime: string; endTime: string; pricePaise: number }> {
  const slotMap = new Map<
    string,
    { startTime: string; endTime: string; pricePaise: number }
  >();

  for (const rule of courtRules) {
    const startMinutes = parseTimeToMinutes(rule.startTime);
    const endMinutes = parseTimeToMinutes(rule.endTime);

    for (let m = startMinutes; m + 60 <= endMinutes; m += 60) {
      const startTime = formatMinutesToTime(m);
      const endTime = formatMinutesToTime(m + 60);
      if (slotMap.has(startTime)) {
        continue;
      }
      const pricePaise = resolveSlotPricePaise(courtRules, slotDateIST, startTime);
      if (pricePaise !== null) {
        slotMap.set(startTime, { startTime, endTime, pricePaise });
      }
    }
  }

  return Array.from(slotMap.values()).sort((a, b) =>
    a.startTime.localeCompare(b.startTime),
  );
}

/**
 * Applies canonical availability precedence: `booked > held > available`.
 */
export function resolveSlotStatus(options: {
  bookingStatus?: string | null;
  bookingExpiresAt?: Date | null;
  hasRedisHold: boolean;
  now?: Date;
}): PublicSlotStatus {
  const now = options.now ?? new Date();
  if (
    options.bookingStatus === "confirmed" ||
    options.bookingStatus === "checked_in"
  ) {
    return "booked";
  }

  if (options.hasRedisHold) {
    return "held";
  }

  if (
    options.bookingStatus === "pending_payment" &&
    (!options.bookingExpiresAt || options.bookingExpiresAt > now)
  ) {
    return "held";
  }

  return "available";
}

export async function getPublicVenueBySlug(
  db: DbClient | AnyPlayosDb,
  slug: string,
): Promise<{
  venue: PublicVenueSummary;
  courts: PublicCourtSummary[];
} | null> {
  const [venueRow] = await db
    .select({
      id: venues.id,
      name: venues.name,
      slug: venues.slug,
      address: venues.address,
      localityName: serviceableLocalities.name,
      localitySlug: serviceableLocalities.slug,
      cityName: cities.name,
      citySlug: cities.slug,
      cancellationCutoffMinutes: venues.cancellationCutoffMinutes,
    })
    .from(venues)
    .innerJoin(
      serviceableLocalities,
      eq(venues.localityId, serviceableLocalities.id),
    )
    .innerJoin(cities, eq(serviceableLocalities.cityId, cities.id))
    .where(
      and(
        eq(venues.slug, slug),
        eq(venues.isActive, true),
        eq(serviceableLocalities.isActive, true),
        eq(cities.isActive, true),
      ),
    )
    .limit(1);

  if (!venueRow) {
    return null;
  }

  const courtRows = await db
    .select({
      id: courts.id,
      venueId: courts.venueId,
      name: courts.name,
      surfaceType: courts.surfaceType,
      sportId: courts.sportId,
      sportSlug: sportsCatalog.slug,
      sportDisplayName: sportsCatalog.displayName,
      sportAssetKey: sportsCatalog.sportAssetKey,
      fallbackAssetKey: sportsCatalog.fallbackAssetKey,
    })
    .from(courts)
    .innerJoin(sportsCatalog, eq(courts.sportId, sportsCatalog.id))
    .where(
      and(
        eq(courts.venueId, venueRow.id),
        eq(courts.isActive, true),
        eq(sportsCatalog.isActive, true),
      ),
    )
    .orderBy(asc(courts.name));

  return {
    venue: venueRow,
    courts: courtRows,
  };
}

export async function getPublicVenueSlotMatrix(options: {
  db: DbClient | AnyPlayosDb;
  slug: string;
  date: string;
  sportSlug?: string | null;
  redisClient?: SlotLockRedisClient;
  now?: Date;
}): Promise<{
  venue: PublicVenueSummary;
  date: string;
  courts: PublicCourtWithSlots[];
} | null> {
  const now = options.now ?? new Date();
  const validatedDate = assertValidFutureOrTodayIstDate(options.date, now);

  const venueData = await getPublicVenueBySlug(options.db, options.slug);
  if (!venueData) {
    return null;
  }

  const filteredCourts = options.sportSlug
    ? venueData.courts.filter((court) => court.sportSlug === options.sportSlug)
    : venueData.courts;

  if (filteredCourts.length === 0) {
    return {
      venue: venueData.venue,
      date: validatedDate,
      courts: [],
    };
  }

  const courtIds = filteredCourts.map((court) => court.id);

  const [rulesRows, activeBookingRows] = await Promise.all([
    options.db
      .select({
        id: pricingRules.id,
        courtId: pricingRules.courtId,
        dayOfWeek: pricingRules.dayOfWeek,
        startTime: pricingRules.startTime,
        endTime: pricingRules.endTime,
        pricePaise: pricingRules.pricePaise,
      })
      .from(pricingRules)
      .where(inArray(pricingRules.courtId, courtIds))
      .orderBy(asc(pricingRules.startTime)),
    options.db
      .select({
        courtId: bookings.courtId,
        startTime: bookings.startTime,
        status: bookings.status,
        expiresAt: bookings.expiresAt,
      })
      .from(bookings)
      .where(
        and(
          inArray(bookings.courtId, courtIds),
          eq(bookings.slotDate, validatedDate),
          notInArray(bookings.status, ["cancelled", "expired"]),
        ),
      ),
  ]);

  const rulesByCourt = new Map<string, PricingRuleRecord[]>();
  for (const rule of rulesRows) {
    const existing = rulesByCourt.get(rule.courtId) ?? [];
    existing.push(rule);
    rulesByCourt.set(rule.courtId, existing);
  }

  const bookingByCourtSlot = new Map<
    string,
    { status: string; expiresAt: Date | null }
  >();
  for (const row of activeBookingRows) {
    const normalizedTime = row.startTime.slice(0, 5);
    bookingByCourtSlot.set(`${row.courtId}:${normalizedTime}`, {
      status: row.status,
      expiresAt: row.expiresAt,
    });
  }

  const candidateSlotsPerCourt = filteredCourts.map((court) => {
    const courtRules = rulesByCourt.get(court.id) ?? [];
    const baseSlots = buildHourlySlotsFromRules(courtRules, validatedDate);
    return { court, baseSlots };
  });

  const allLockCoords = candidateSlotsPerCourt.flatMap(({ court, baseSlots }) =>
    baseSlots.map((slot) => ({
      venueId: venueData.venue.id,
      courtId: court.id,
      slotDate: validatedDate,
      startTime: slot.startTime,
    })),
  );

  const redisHolds = await getActiveSlotHolds({
    slots: allLockCoords,
    redisClient: options.redisClient,
  });

  const courtsWithSlots: PublicCourtWithSlots[] = candidateSlotsPerCourt.map(
    ({ court, baseSlots }) => ({
      ...court,
      slots: baseSlots.map((slot) => {
        const lockKey = buildSlotLockKey({
          venueId: venueData.venue.id,
          courtId: court.id,
          slotDate: validatedDate,
          startTime: slot.startTime,
        });
        const hasRedisHold = redisHolds.get(lockKey) !== null &&
          redisHolds.get(lockKey) !== undefined;
        const bookingInfo = bookingByCourtSlot.get(
          `${court.id}:${slot.startTime}`,
        );

        const status = resolveSlotStatus({
          bookingStatus: bookingInfo?.status ?? null,
          bookingExpiresAt: bookingInfo?.expiresAt ?? null,
          hasRedisHold,
          now,
        });

        return {
          startTime: slot.startTime,
          endTime: slot.endTime,
          pricePaise: slot.pricePaise,
          status,
        };
      }),
    }),
  );

  return {
    venue: venueData.venue,
    date: validatedDate,
    courts: courtsWithSlots,
  };
}
