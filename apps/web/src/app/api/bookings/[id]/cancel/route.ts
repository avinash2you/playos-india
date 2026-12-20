import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  bookings,
  courts,
  getDb,
  platformConfigs,
  venues,
} from "@playos/db";
import {
  computeFullRefundAmountPaise,
  getPaymentProvider,
  recordFullBookingRefundLedger,
} from "@playos/payments";
import { createErrorEnvelope, uuidSchema } from "@playos/validators";
import { authorizeVenueRecord, requireApiSession } from "@/lib/auth/rbac";
import { createDrizzleLedgerRepository } from "@/lib/payments/drizzle-ledger-repo";
import { forceDeleteSlotLock } from "@/lib/redis/slot-lock";

export const dynamic = "force-dynamic";

const cancelRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .optional();

class BookingCancellationConflictError extends Error {
  constructor() {
    super("Booking is no longer in confirmed state.");
    this.name = "BookingCancellationConflictError";
  }
}

export async function POST(
  request: Request,
  context: { params: { id: string } },
) {
  const auth = await requireApiSession(request);
  if (!auth.ok) {
    return auth.response;
  }

  const parsedId = uuidSchema.safeParse(context.params.id);
  if (!parsedId.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Booking id must be a valid UUID."),
      { status: 400 },
    );
  }

  let reason: string | undefined;
  try {
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      const parsedBody = cancelRequestSchema.safeParse(JSON.parse(rawText));
      if (!parsedBody.success) {
        return NextResponse.json(
          createErrorEnvelope("VALIDATION_ERROR", "Invalid cancellation request."),
          { status: 400 },
        );
      }
      reason = parsedBody.data?.reason;
    }
  } catch {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Request body must be valid JSON."),
      { status: 400 },
    );
  }

  const db = getDb();

  const [[bookingRow], [cutoffConfigRow]] = await Promise.all([
    db
      .select({
        id: bookings.id,
        bookingReference: bookings.bookingReference,
        userId: bookings.userId,
        courtId: bookings.courtId,
        slotDate: bookings.slotDate,
        startTime: bookings.startTime,
        endTime: bookings.endTime,
        basePricePaise: bookings.basePricePaise,
        platformFeePaise: bookings.platformFeePaise,
        totalPricePaise: bookings.totalPricePaise,
        status: bookings.status,
        bookingSource: bookings.bookingSource,
        razorpayOrderId: bookings.razorpayOrderId,
        razorpayPaymentId: bookings.razorpayPaymentId,
        venueId: venues.id,
        venueOwnerId: venues.ownerId,
        venueCancellationCutoffMinutes: venues.cancellationCutoffMinutes,
      })
      .from(bookings)
      .innerJoin(courts, eq(bookings.courtId, courts.id))
      .innerJoin(venues, eq(courts.venueId, venues.id))
      .where(eq(bookings.id, parsedId.data))
      .limit(1),
    db
      .select({ valueJson: platformConfigs.valueJson })
      .from(platformConfigs)
      .where(eq(platformConfigs.key, "default_cancellation_cutoff_minutes"))
      .limit(1),
  ]);

  if (!bookingRow) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Booking not found."),
      { status: 404 },
    );
  }

  const isBookingOwner = bookingRow.userId === auth.session.userId;
  const venueAccess = authorizeVenueRecord(
    auth.session,
    { id: bookingRow.venueId, ownerId: bookingRow.venueOwnerId },
    { allowStaff: true },
  );
  const isEmergencyVenueCancel = venueAccess.allowed;

  if (!isBookingOwner && !isEmergencyVenueCancel) {
    return NextResponse.json(
      createErrorEnvelope(
        "FORBIDDEN",
        "You are not authorized to cancel this booking.",
      ),
      { status: 403 },
    );
  }

  if (bookingRow.status === "cancelled") {
    return NextResponse.json(
      createErrorEnvelope("ALREADY_CANCELLED", "Booking is already cancelled."),
      { status: 400 },
    );
  }

  if (bookingRow.status !== "confirmed") {
    return NextResponse.json(
      createErrorEnvelope(
        "INVALID_BOOKING_STATUS",
        `Cannot cancel booking in '${bookingRow.status}' status.`,
      ),
      { status: 400 },
    );
  }

  // Enforce DB cancellation cutoff window for players; venue owners/staff can emergency-cancel anytime.
  if (!isEmergencyVenueCancel) {
    const dbDefaultCutoffRaw = Number(cutoffConfigRow?.valueJson);
    if (!Number.isInteger(dbDefaultCutoffRaw) || dbDefaultCutoffRaw < 0) {
      return NextResponse.json(
        createErrorEnvelope(
          "INTERNAL_ERROR",
          "Platform default_cancellation_cutoff_minutes configuration is missing.",
        ),
        { status: 500 },
      );
    }

    const cutoffMinutes =
      bookingRow.venueCancellationCutoffMinutes ?? dbDefaultCutoffRaw;
    const normalizedStart = String(bookingRow.startTime).slice(0, 5);
    const slotStartMs = new Date(
      `${String(bookingRow.slotDate)}T${normalizedStart}:00+05:30`,
    ).getTime();
    const remainingMinutes = (slotStartMs - Date.now()) / 60_000;

    if (remainingMinutes < cutoffMinutes) {
      return NextResponse.json(
        createErrorEnvelope(
          "CANCELLATION_WINDOW_CLOSED",
          `Self-service cancellation closes ${cutoffMinutes} minutes before slot start.`,
          { cutoffMinutes, remainingMinutes: Math.floor(remainingMinutes) },
        ),
        { status: 400 },
      );
    }
  }

  const refundMath = computeFullRefundAmountPaise({
    basePricePaise: bookingRow.basePricePaise,
    platformFeePaise: bookingRow.platformFeePaise,
    totalPricePaise: bookingRow.totalPricePaise,
  });

  try {
    await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(bookings)
        .set({ status: "cancelled" })
        .where(
          and(
            eq(bookings.id, bookingRow.id),
            eq(bookings.status, "confirmed"),
          ),
        )
        .returning({ id: bookings.id });

      if (!updated) {
        throw new BookingCancellationConflictError();
      }

      await recordFullBookingRefundLedger({
        repo: createDrizzleLedgerRepository(tx),
        bookingId: bookingRow.id,
        venueId: bookingRow.venueId,
        basePricePaise: refundMath.basePricePaise,
        platformFeePaise: refundMath.platformFeePaise,
        totalPricePaise: refundMath.amountRefundedPaise,
        idempotencyPrefix: `refund_${bookingRow.id}`,
        descriptionPrefix: reason
          ? `Refund ${bookingRow.bookingReference} (${reason})`
          : `Refund ${bookingRow.bookingReference}`,
      });
    });
  } catch (error) {
    if (error instanceof BookingCancellationConflictError) {
      return NextResponse.json(
        createErrorEnvelope(
          "ALREADY_CANCELLED",
          "Booking was already cancelled or updated.",
        ),
        { status: 400 },
      );
    }
    throw error;
  }

  // Ensure any stale Redis lock on this slot is cleared immediately so the slot is re-bookable.
  await forceDeleteSlotLock({
    venueId: bookingRow.venueId,
    courtId: bookingRow.courtId,
    slotDate: String(bookingRow.slotDate),
    startTime: String(bookingRow.startTime).slice(0, 5),
  }).catch(() => undefined);

  const paymentProvider = getPaymentProvider();
  const refundResult = await paymentProvider.initiateRefund({
    paymentId:
      bookingRow.razorpayPaymentId ??
      bookingRow.razorpayOrderId ??
      `booking_${bookingRow.id}`,
    amountPaise: refundMath.amountRefundedPaise,
    receipt: `refund_${bookingRow.bookingReference}`,
    notes: {
      bookingId: bookingRow.id,
      cancelledByUserId: auth.session.userId,
      emergencyOverride: isEmergencyVenueCancel ? "true" : "false",
    },
  });

  return NextResponse.json(
    {
      bookingId: bookingRow.id,
      bookingReference: bookingRow.bookingReference,
      status: "cancelled",
      amountRefundedPaise: refundMath.amountRefundedPaise,
      basePriceRefundedPaise: refundMath.basePricePaise,
      platformFeeRefundedPaise: refundMath.platformFeePaise,
      retainedFeePaise: 0,
      refundId: refundResult.providerRefundId,
      refundStatus: refundResult.status,
      emergencyOverride: isEmergencyVenueCancel,
    },
    { status: 200 },
  );
}
