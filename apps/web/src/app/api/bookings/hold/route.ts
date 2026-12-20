import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  bookings,
  courts,
  getDb,
  platformConfigs,
  pricingRules,
  venueRegulars,
  venues,
} from "@playos/db";
import {
  createErrorEnvelope,
  holdBookingInputSchema,
  holdBookingResponseSchema,
} from "@playos/validators";
import { requireApiSession } from "@/lib/auth/rbac";
import {
  InvalidSlotDateError,
  assertValidFutureOrTodayIstDate,
} from "@/lib/availability/slot-matrix";
import { getBookingOrderCreator } from "@/lib/bookings/payment-order";
import {
  formatMinutesToTime,
  parseTimeToMinutes,
  resolveSlotPricePaise,
} from "@/lib/pricing/calculator";
import { acquireSlotLock, releaseSlotLock } from "@/lib/redis/slot-lock";

export const dynamic = "force-dynamic";

const DEFAULT_MARKETPLACE_COMMISSION_BPS = 800;
const DEV_FALLBACK_QR_SECRET =
  "playos-dev-qr-hmac-secret-do-not-use-in-production-32chars";

function getQrHmacSecret(): string {
  const configured = process.env.QR_HMAC_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.APP_ENV === "production") {
    throw new Error("QR_HMAC_SECRET is required in production.");
  }
  return DEV_FALLBACK_QR_SECRET;
}

function generateBookingReference(slotDate: string): string {
  const ym = slotDate.slice(0, 7).replace("-", "");
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `PLY-${ym}-${suffix}`;
}

function signBookingQrSecret(payload: {
  bookingId: string;
  courtId: string;
  slotDate: string;
  startTime: string;
}): string {
  const canonical = `${payload.bookingId}:${payload.courtId}:${payload.slotDate}:${payload.startTime}`;
  return crypto
    .createHmac("sha256", getQrHmacSecret())
    .update(canonical)
    .digest("hex");
}

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const maybeRecord = error as { code?: unknown; cause?: unknown };
  if (maybeRecord.code === "23505") {
    return true;
  }
  if (maybeRecord.cause && typeof maybeRecord.cause === "object") {
    return (maybeRecord.cause as { code?: unknown }).code === "23505";
  }
  return false;
}

export async function POST(request: Request) {
  const auth = await requireApiSession(request);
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

  const parsed = holdBookingInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Invalid booking hold request.", {
        issues: parsed.error.flatten().fieldErrors,
      }),
      { status: 400 },
    );
  }

  const input = parsed.data;
  try {
    assertValidFutureOrTodayIstDate(input.slotDate);
  } catch (error) {
    if (error instanceof InvalidSlotDateError) {
      return NextResponse.json(
        createErrorEnvelope("INVALID_DATE", error.message),
        { status: 400 },
      );
    }
    throw error;
  }

  const db = getDb();
  const [courtRow] = await db
    .select({
      courtId: courts.id,
      venueId: venues.id,
      courtActive: courts.isActive,
      venueActive: venues.isActive,
    })
    .from(courts)
    .innerJoin(venues, eq(courts.venueId, venues.id))
    .where(eq(courts.id, input.courtId))
    .limit(1);

  if (!courtRow || !courtRow.courtActive || !courtRow.venueActive) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Court or venue not found or inactive."),
      { status: 404 },
    );
  }

  // 1) Acquire atomic 5-minute Redis slot lock (`SET NX EX <ttl>`).
  const lockResult = await acquireSlotLock({
    venueId: courtRow.venueId,
    courtId: courtRow.courtId,
    slotDate: input.slotDate,
    startTime: input.startTime,
    userId: auth.session.userId,
  });

  if (!lockResult.acquired) {
    return NextResponse.json(
      createErrorEnvelope(
        "SLOT_ALREADY_LOCKED",
        "Another player is currently checking out this slot.",
        { retryAfterSeconds: lockResult.retryAfterSeconds },
      ),
      { status: 409 },
    );
  }

  let insertedBookingId: string | null = null;
  const releaseLockSafe = async () => {
    await releaseSlotLock({
      venueId: courtRow.venueId,
      courtId: courtRow.courtId,
      slotDate: input.slotDate,
      startTime: input.startTime,
      userId: auth.session.userId,
    }).catch(() => undefined);
  };

  try {
    // 2) Resolve base price strictly from DB pricing_rules + regular/commission attribution.
    const [courtRules, [regularRow], [commissionConfig]] = await Promise.all([
      db
        .select()
        .from(pricingRules)
        .where(eq(pricingRules.courtId, courtRow.courtId)),
      db
        .select({
          id: venueRegulars.id,
          isDirectRegular: venueRegulars.isDirectRegular,
        })
        .from(venueRegulars)
        .where(
          and(
            eq(venueRegulars.venueId, courtRow.venueId),
            eq(venueRegulars.userId, auth.session.userId),
          ),
        )
        .limit(1),
      db
        .select({ valueJson: platformConfigs.valueJson })
        .from(platformConfigs)
        .where(eq(platformConfigs.key, "marketplace_commission_bps"))
        .limit(1),
    ]);

    const basePricePaise = resolveSlotPricePaise(
      courtRules,
      input.slotDate,
      input.startTime,
    );

    if (basePricePaise === null) {
      await releaseLockSafe();
      return NextResponse.json(
        createErrorEnvelope(
          "VALIDATION_ERROR",
          "No active pricing rule covers the requested slot date and time.",
        ),
        { status: 400 },
      );
    }

    const commissionBpsRaw = Number(commissionConfig?.valueJson);
    const commissionBps =
      Number.isInteger(commissionBpsRaw) && commissionBpsRaw >= 0
        ? commissionBpsRaw
        : DEFAULT_MARKETPLACE_COMMISSION_BPS;

    const isZeroFeeBooking =
      input.bookingSource === "direct_link" ||
      regularRow?.isDirectRegular === true;

    const platformFeePaise = isZeroFeeBooking
      ? 0
      : Math.round((basePricePaise * commissionBps) / 10_000);
    const totalPricePaise = basePricePaise + platformFeePaise;

    // 3) Insert pending_payment booking protected by PG partial unique index `unique_active_court_slot`.
    const bookingId = crypto.randomUUID();
    const bookingReference = generateBookingReference(input.slotDate);
    const checkInPin = crypto.randomInt(100_000, 1_000_000).toString();
    const qrCodeSecret = signBookingQrSecret({
      bookingId,
      courtId: courtRow.courtId,
      slotDate: input.slotDate,
      startTime: input.startTime,
    });
    const endTime = formatMinutesToTime(parseTimeToMinutes(input.startTime) + 60);
    const expiresAt = new Date(Date.now() + lockResult.ttlSeconds * 1000);

    try {
      await db.insert(bookings).values({
        id: bookingId,
        bookingReference,
        courtId: courtRow.courtId,
        userId: auth.session.userId,
        slotDate: input.slotDate,
        startTime: input.startTime,
        endTime,
        basePricePaise,
        platformFeePaise,
        totalPricePaise,
        status: "pending_payment",
        bookingSource: input.bookingSource,
        checkInPin,
        qrCodeSecret,
        expiresAt,
      });
      insertedBookingId = bookingId;
    } catch (dbErr) {
      if (isPgUniqueViolation(dbErr)) {
        await releaseLockSafe();
        return NextResponse.json(
          createErrorEnvelope(
            "SLOT_ALREADY_LOCKED",
            "This court slot is already reserved or booked.",
            { retryAfterSeconds: lockResult.ttlSeconds },
          ),
          { status: 409 },
        );
      }
      throw dbErr;
    }

    // 4) Initiate gateway order and persist razorpay_order_id.
    const orderResult = await getBookingOrderCreator().createOrder({
      amountPaise: totalPricePaise,
      currency: "INR",
      receipt: bookingReference,
      notes: {
        bookingId,
        venueId: courtRow.venueId,
        courtId: courtRow.courtId,
      },
    });

    await db
      .update(bookings)
      .set({ razorpayOrderId: orderResult.providerOrderId })
      .where(eq(bookings.id, bookingId));

    const payload = holdBookingResponseSchema.parse({
      bookingId,
      bookingReference,
      razorpayOrderId: orderResult.providerOrderId,
      expiresAt: expiresAt.toISOString(),
      basePricePaise,
      platformFeePaise,
      totalPricePaise,
      holdTtlSeconds: lockResult.ttlSeconds,
    });

    return NextResponse.json(payload, { status: 201 });
  } catch (error) {
    // 5) Clean up both Redis lock and orphaned pending_payment booking on any failure.
    if (insertedBookingId) {
      await db
        .update(bookings)
        .set({ status: "expired" })
        .where(eq(bookings.id, insertedBookingId))
        .catch(() => undefined);
    }
    await releaseLockSafe();

    return NextResponse.json(
      createErrorEnvelope(
        "INTERNAL_ERROR",
        error instanceof Error
          ? error.message
          : "Unable to create slot hold.",
      ),
      { status: 500 },
    );
  }
}
