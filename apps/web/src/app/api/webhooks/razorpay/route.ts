import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  bookings,
  courts,
  getDb,
  webhookEvents,
  type AnyPlayosDb,
} from "@playos/db";
import {
  getPaymentProvider,
  recordConfirmedBookingLedger,
} from "@playos/payments";
import { createErrorEnvelope, type BookingSource } from "@playos/validators";
import { dispatchBookingConfirmationAsync } from "@/lib/notifications/ticket-dispatcher";
import { createDrizzleLedgerRepository } from "@/lib/payments/drizzle-ledger-repo";
import { forceDeleteSlotLock } from "@/lib/redis/slot-lock";

export const dynamic = "force-dynamic";

interface RazorpayWebhookPayload {
  event?: string;
  payload?: {
    payment?: {
      id?: string;
      order_id?: string;
      entity?: {
        id?: string;
        order_id?: string;
      };
    };
  };
  payment?: {
    id?: string;
    order_id?: string;
    entity?: {
      id?: string;
      order_id?: string;
    };
  };
}

function extractCapturedPayment(body: RazorpayWebhookPayload): {
  paymentId: string;
  orderId: string;
} | null {
  const paymentObj =
    body.payload?.payment?.entity ??
    body.payload?.payment ??
    body.payment?.entity ??
    body.payment;

  const paymentId = paymentObj?.id?.trim();
  const orderId = paymentObj?.order_id?.trim();
  if (!paymentId || !orderId) {
    return null;
  }
  return { paymentId, orderId };
}

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const maybe = error as { code?: unknown; cause?: unknown };
  if (maybe.code === "23505") {
    return true;
  }
  if (maybe.cause && typeof maybe.cause === "object") {
    return (maybe.cause as { code?: unknown }).code === "23505";
  }
  return false;
}

class BookingNotFoundForOrderError extends Error {
  constructor(orderId: string) {
    super(`No booking found for razorpayOrderId=${orderId}`);
    this.name = "BookingNotFoundForOrderError";
  }
}

// Coalesce concurrent identical payment captures in-process as an extra guard
// alongside PostgreSQL UNIQUE constraint on `webhook_events.event_key`.
const inFlightEventKeys = new Map<string, Promise<{ duplicate: boolean }>>();

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature") ?? "";

  const paymentProvider = getPaymentProvider();
  const isValidSignature = paymentProvider.verifyWebhookSignature({
    rawBody,
    signature,
  });

  if (!isValidSignature) {
    return NextResponse.json(
      createErrorEnvelope(
        "INVALID_SIGNATURE",
        "Invalid X-Razorpay-Signature webhook signature.",
      ),
      { status: 400 },
    );
  }

  let parsedPayload: RazorpayWebhookPayload;
  try {
    parsedPayload = JSON.parse(rawBody) as RazorpayWebhookPayload;
  } catch {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Webhook body must be valid JSON."),
      { status: 400 },
    );
  }

  if (parsedPayload.event !== "payment.captured") {
    return NextResponse.json({ received: true, ignored: true }, { status: 200 });
  }

  const captured = extractCapturedPayment(parsedPayload);
  if (!captured) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "Webhook payload missing payment.id or payment.order_id.",
      ),
      { status: 400 },
    );
  }

  const eventKey = `rzp_pay_${captured.paymentId}`;
  const payloadHash = crypto.createHash("sha256").update(rawBody).digest("hex");

  const existingInFlight = inFlightEventKeys.get(eventKey);
  if (existingInFlight) {
    await existingInFlight.catch(() => undefined);
    return NextResponse.json({ received: true, duplicate: true }, { status: 200 });
  }

  const db = getDb();

  const processPromise = (async (): Promise<{
    duplicate: boolean;
    confirmed?: {
      bookingId: string;
      venueId: string;
      courtId: string;
      slotDate: string;
      startTime: string;
      userId: string;
    };
  }> => {
    try {
      return await db.transaction(async (tx) => {
        const insertedEvent = await tx
          .insert(webhookEvents)
          .values({
            provider: "razorpay",
            eventKey,
            eventType: "payment.captured",
            payloadHash,
          })
          .onConflictDoNothing({ target: webhookEvents.eventKey })
          .returning({ id: webhookEvents.id });

        if (insertedEvent.length === 0) {
          return { duplicate: true };
        }

        const [bookingRow] = await tx
          .select({
            id: bookings.id,
            bookingReference: bookings.bookingReference,
            courtId: bookings.courtId,
            venueId: courts.venueId,
            userId: bookings.userId,
            slotDate: bookings.slotDate,
            startTime: bookings.startTime,
            totalPricePaise: bookings.totalPricePaise,
            platformFeePaise: bookings.platformFeePaise,
            status: bookings.status,
            bookingSource: bookings.bookingSource,
          })
          .from(bookings)
          .innerJoin(courts, eq(bookings.courtId, courts.id))
          .where(eq(bookings.razorpayOrderId, captured.orderId))
          .limit(1);

        if (!bookingRow) {
          throw new BookingNotFoundForOrderError(captured.orderId);
        }

        if (
          bookingRow.status === "confirmed" ||
          bookingRow.status === "checked_in"
        ) {
          return { duplicate: true };
        }

        const [updated] = await tx
          .update(bookings)
          .set({
            status: "confirmed",
            razorpayPaymentId: captured.paymentId,
            expiresAt: null,
          })
          .where(
            and(
              eq(bookings.id, bookingRow.id),
              eq(bookings.status, "pending_payment"),
            ),
          )
          .returning({ id: bookings.id });

        if (!updated) {
          return { duplicate: true };
        }

        await recordConfirmedBookingLedger({
          repo: createDrizzleLedgerRepository(tx as unknown as AnyPlayosDb),
          bookingId: bookingRow.id,
          venueId: bookingRow.venueId,
          userId: bookingRow.userId,
          bookingSource: bookingRow.bookingSource as BookingSource,
          totalPricePaise: bookingRow.totalPricePaise,
          platformFeePaise: bookingRow.platformFeePaise,
          idempotencyPrefix: eventKey,
          descriptionPrefix: `Booking ${bookingRow.bookingReference}`,
        });

        return {
          duplicate: false,
          confirmed: {
            bookingId: bookingRow.id,
            venueId: bookingRow.venueId,
            courtId: bookingRow.courtId,
            slotDate: bookingRow.slotDate,
            startTime: bookingRow.startTime.slice(0, 5),
            userId: bookingRow.userId,
          },
        };
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        return { duplicate: true };
      }
      throw error;
    }
  })();

  inFlightEventKeys.set(eventKey, processPromise);

  try {
    const result = await processPromise;

    if (!result.duplicate && result.confirmed) {
      await forceDeleteSlotLock({
        venueId: result.confirmed.venueId,
        courtId: result.confirmed.courtId,
        slotDate: result.confirmed.slotDate,
        startTime: result.confirmed.startTime,
      }).catch(() => undefined);

      void dispatchBookingConfirmationAsync({
        bookingId: result.confirmed.bookingId,
        courtId: result.confirmed.courtId,
        slotDate: result.confirmed.slotDate,
        startTime: result.confirmed.startTime,
        userId: result.confirmed.userId,
      }).catch(() => undefined);
    }

    return NextResponse.json(
      result.duplicate ? { received: true, duplicate: true } : { received: true },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof BookingNotFoundForOrderError) {
      return NextResponse.json(
        createErrorEnvelope("NOT_FOUND", error.message),
        { status: 404 },
      );
    }
    throw error;
  } finally {
    inFlightEventKeys.delete(eventKey);
  }
}
