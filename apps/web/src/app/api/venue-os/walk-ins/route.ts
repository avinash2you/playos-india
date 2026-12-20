import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  bookings,
  courts,
  getDb,
  pricingRules,
  users,
  venues,
} from "@playos/db";
import { recordConfirmedBookingLedger } from "@playos/payments";
import {
  createErrorEnvelope,
  indianPhoneSchema,
  istDateSchema,
  slotTimeSchema,
  uuidSchema,
} from "@playos/validators";
import { authorizeVenueRecord, requireApiSession } from "@/lib/auth/rbac";
import {
  InvalidSlotDateError,
  assertValidFutureOrTodayIstDate,
} from "@/lib/availability/slot-matrix";
import { signBookingQrHmac } from "@/lib/notifications/qr-ticket";
import { dispatchBookingConfirmationAsync } from "@/lib/notifications/ticket-dispatcher";
import { createDrizzleLedgerRepository } from "@/lib/payments/drizzle-ledger-repo";
import {
  formatMinutesToTime,
  parseTimeToMinutes,
  resolveSlotPricePaise,
} from "@/lib/pricing/calculator";
import { acquireSlotLock, releaseSlotLock } from "@/lib/redis/slot-lock";

export const dynamic = "force-dynamic";

const walkInInputSchema = z.object({
  courtId: uuidSchema,
  slotDate: istDateSchema,
  startTime: slotTimeSchema,
  customerPhone: indianPhoneSchema,
  customerName: z.string().trim().min(1).max(120).optional(),
  paymentMethod: z.enum(["cash", "direct_upi"]).default("cash"),
});

function generateBookingReference(slotDate: string): string {
  const ym = slotDate.slice(0, 7).replace("-", "");
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `PLY-${ym}-${suffix}`;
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
  const auth = await requireApiSession(request, {
    allowedRoles: ["venue_staff", "venue_owner", "admin"],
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

  const parsed = walkInInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Invalid walk-in booking payload.", {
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
      venueOwnerId: venues.ownerId,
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

  const access = authorizeVenueRecord(
    auth.session,
    { id: courtRow.venueId, ownerId: courtRow.venueOwnerId },
    { allowStaff: true },
  );
  if (!access.allowed) {
    return NextResponse.json(createErrorEnvelope(access.code, access.message), {
      status: access.status,
    });
  }

  // Acquire temporary Redis lock to respect active online checkouts (`409` if held).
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
        "This court slot is currently held by an online checkout.",
        { retryAfterSeconds: lockResult.retryAfterSeconds },
      ),
      { status: 409 },
    );
  }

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
    const courtRules = await db
      .select()
      .from(pricingRules)
      .where(eq(pricingRules.courtId, courtRow.courtId));

    const basePricePaise = resolveSlotPricePaise(
      courtRules,
      input.slotDate,
      input.startTime,
    );

    if (basePricePaise === null) {
      return NextResponse.json(
        createErrorEnvelope(
          "VALIDATION_ERROR",
          "No active pricing rule covers the requested walk-in slot.",
        ),
        { status: 400 },
      );
    }

    // Upsert player by E.164 phone.
    await db
      .insert(users)
      .values({
        phone: input.customerPhone,
        fullName: input.customerName ?? null,
        role: "player",
      })
      .onConflictDoNothing({ target: users.phone });

    const [customerUser] = await db
      .select({ id: users.id, phone: users.phone })
      .from(users)
      .where(eq(users.phone, input.customerPhone))
      .limit(1);

    if (!customerUser) {
      throw new Error("Failed to resolve customer user record.");
    }

    const bookingId = crypto.randomUUID();
    const bookingReference = generateBookingReference(input.slotDate);
    const checkInPin = crypto.randomInt(100_000, 1_000_000).toString();
    const qrCodeSecret = signBookingQrHmac({
      bookingId,
      courtId: courtRow.courtId,
      slotDate: input.slotDate,
      startTime: input.startTime,
    });
    const endTime = formatMinutesToTime(parseTimeToMinutes(input.startTime) + 60);
    const platformFeePaise = 0;
    const totalPricePaise = basePricePaise;

    try {
      await db.insert(bookings).values({
        id: bookingId,
        bookingReference,
        courtId: courtRow.courtId,
        userId: customerUser.id,
        slotDate: input.slotDate,
        startTime: input.startTime,
        endTime,
        basePricePaise,
        platformFeePaise,
        totalPricePaise,
        status: "confirmed",
        bookingSource: "walk_in",
        checkInPin,
        qrCodeSecret,
      });
    } catch (dbErr) {
      if (isPgUniqueViolation(dbErr)) {
        return NextResponse.json(
          createErrorEnvelope(
            "SLOT_ALREADY_LOCKED",
            "This court slot already has an active booking.",
            { retryAfterSeconds: lockResult.ttlSeconds },
          ),
          { status: 409 },
        );
      }
      throw dbErr;
    }

    await recordConfirmedBookingLedger({
      repo: createDrizzleLedgerRepository(db),
      bookingId,
      venueId: courtRow.venueId,
      userId: customerUser.id,
      bookingSource: "walk_in",
      totalPricePaise,
      platformFeePaise: 0,
      idempotencyPrefix: `walkin:${bookingId}:${input.paymentMethod}`,
      descriptionPrefix: `Walk-in (${input.paymentMethod}) ${bookingReference}`,
    });

    await dispatchBookingConfirmationAsync({
      bookingId,
      courtId: courtRow.courtId,
      slotDate: input.slotDate,
      startTime: input.startTime,
      userId: customerUser.id,
    });

    return NextResponse.json(
      {
        booking: {
          id: bookingId,
          bookingReference,
          courtId: courtRow.courtId,
          userId: customerUser.id,
          customerPhone: customerUser.phone,
          slotDate: input.slotDate,
          startTime: input.startTime,
          endTime,
          basePricePaise,
          platformFeePaise,
          totalPricePaise,
          status: "confirmed",
          bookingSource: "walk_in",
          paymentMethod: input.paymentMethod,
          checkInPin,
        },
      },
      { status: 201 },
    );
  } finally {
    await releaseLockSafe();
  }
}
