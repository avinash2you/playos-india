import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { bookings, courts, getDb, venues } from "@playos/db";
import { createErrorEnvelope, uuidSchema } from "@playos/validators";
import { authorizeVenueRecord, requireApiSession } from "@/lib/auth/rbac";
import { getCurrentIstDateString } from "@/lib/availability/slot-matrix";
import {
  verifyBookingQrHmac,
  verifyBookingQrToken,
} from "@/lib/notifications/qr-ticket";

export const dynamic = "force-dynamic";

const checkInInputSchema = z
  .object({
    courtId: uuidSchema,
    qrSecret: z.string().trim().min(1).max(1024).optional(),
    pin: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "PIN must be a 6-digit code.")
      .optional(),
  })
  .refine((val) => Boolean(val.qrSecret || val.pin), {
    message: "Either qrSecret or 6-digit pin is required.",
  });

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

  const parsed = checkInInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Invalid check-in payload.", {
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
      venueOwnerId: venues.ownerId,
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

  const todayIst = getCurrentIstDateString();
  const venueCourts = await db
    .select({ id: courts.id })
    .from(courts)
    .where(eq(courts.venueId, courtRow.venueId));
  const venueCourtIds = venueCourts.map((c) => c.id);

  let targetBooking:
    | {
        id: string;
        bookingReference: string;
        courtId: string;
        slotDate: string;
        startTime: string;
        endTime: string;
        status: string;
        checkedInAt: Date | null;
      }
    | undefined;

  if (input.qrSecret) {
    const decodedToken = verifyBookingQrToken(input.qrSecret);
    if (decodedToken) {
      if (decodedToken.courtId !== input.courtId) {
        return NextResponse.json(
          createErrorEnvelope(
            "WRONG_COURT",
            "QR pass is assigned to a different court.",
          ),
          { status: 400 },
        );
      }

      if (decodedToken.slotDate !== todayIst) {
        return NextResponse.json(
          createErrorEnvelope(
            "INVALID_BOOKING_DATE",
            `QR pass is valid for ${decodedToken.slotDate}, not today (${todayIst}).`,
          ),
          { status: 400 },
        );
      }

      const [found] = await db
        .select({
          id: bookings.id,
          bookingReference: bookings.bookingReference,
          courtId: bookings.courtId,
          slotDate: bookings.slotDate,
          startTime: bookings.startTime,
          endTime: bookings.endTime,
          status: bookings.status,
          checkedInAt: bookings.checkedInAt,
        })
        .from(bookings)
        .where(eq(bookings.id, decodedToken.bookingId))
        .limit(1);

      if (!found) {
        return NextResponse.json(
          createErrorEnvelope("NOT_FOUND", "Booking not found for QR pass."),
          { status: 404 },
        );
      }
      targetBooking = found;
    } else {
      // Support raw 64-char hex HMAC `qrCodeSecret` matched against today's bookings in this venue.
      const todayBookings = await db
        .select({
          id: bookings.id,
          bookingReference: bookings.bookingReference,
          courtId: bookings.courtId,
          slotDate: bookings.slotDate,
          startTime: bookings.startTime,
          endTime: bookings.endTime,
          status: bookings.status,
          checkedInAt: bookings.checkedInAt,
        })
        .from(bookings)
        .where(
          and(
            inArray(bookings.courtId, venueCourtIds),
            eq(bookings.slotDate, todayIst),
            inArray(bookings.status, ["confirmed", "checked_in"]),
          ),
        );

      const matched = todayBookings.find((b) =>
        verifyBookingQrHmac(
          {
            bookingId: b.id,
            courtId: b.courtId,
            slotDate: String(b.slotDate),
            startTime: String(b.startTime).slice(0, 5),
          },
          input.qrSecret ?? "",
        ),
      );

      if (!matched) {
        return NextResponse.json(
          createErrorEnvelope(
            "INVALID_QR_SIGNATURE",
            "Invalid or tampered QR check-in signature.",
          ),
          { status: 400 },
        );
      }

      if (matched.courtId !== input.courtId) {
        return NextResponse.json(
          createErrorEnvelope(
            "WRONG_COURT",
            "QR pass is assigned to a different court.",
          ),
          { status: 400 },
        );
      }

      targetBooking = matched;
    }
  } else if (input.pin) {
    const todayPinBookings = await db
      .select({
        id: bookings.id,
        bookingReference: bookings.bookingReference,
        courtId: bookings.courtId,
        slotDate: bookings.slotDate,
        startTime: bookings.startTime,
        endTime: bookings.endTime,
        status: bookings.status,
        checkedInAt: bookings.checkedInAt,
      })
      .from(bookings)
      .where(
        and(
          inArray(bookings.courtId, venueCourtIds),
          eq(bookings.slotDate, todayIst),
          eq(bookings.checkInPin, input.pin),
          inArray(bookings.status, ["confirmed", "checked_in"]),
        ),
      );

    const onRequestedCourt = todayPinBookings.find(
      (b) => b.courtId === input.courtId,
    );

    if (!onRequestedCourt) {
      if (todayPinBookings.length > 0) {
        return NextResponse.json(
          createErrorEnvelope(
            "WRONG_COURT",
            "Check-in PIN belongs to another court at this venue.",
          ),
          { status: 400 },
        );
      }

      return NextResponse.json(
        createErrorEnvelope(
          "NOT_FOUND",
          "No active booking found for this PIN today.",
        ),
        { status: 404 },
      );
    }

    targetBooking = onRequestedCourt;
  }

  if (!targetBooking) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Booking not found."),
      { status: 404 },
    );
  }

  if (targetBooking.status === "checked_in") {
    return NextResponse.json(
      createErrorEnvelope(
        "ALREADY_CHECKED_IN",
        "This booking has already been checked in.",
      ),
      { status: 400 },
    );
  }

  if (targetBooking.status !== "confirmed") {
    return NextResponse.json(
      createErrorEnvelope(
        "INVALID_BOOKING_STATUS",
        `Cannot check in booking in '${targetBooking.status}' status.`,
      ),
      { status: 400 },
    );
  }

  const now = new Date();
  const [updated] = await db
    .update(bookings)
    .set({
      status: "checked_in",
      checkedInAt: now,
    })
    .where(
      and(eq(bookings.id, targetBooking.id), eq(bookings.status, "confirmed")),
    )
    .returning({
      id: bookings.id,
      bookingReference: bookings.bookingReference,
      courtId: bookings.courtId,
      slotDate: bookings.slotDate,
      startTime: bookings.startTime,
      endTime: bookings.endTime,
      status: bookings.status,
      checkedInAt: bookings.checkedInAt,
    });

  if (!updated) {
    return NextResponse.json(
      createErrorEnvelope(
        "ALREADY_CHECKED_IN",
        "This booking has already been checked in.",
      ),
      { status: 400 },
    );
  }

  return NextResponse.json(
    {
      booking: {
        ...updated,
        startTime: String(updated.startTime).slice(0, 5),
        endTime: String(updated.endTime).slice(0, 5),
        checkedInAt: updated.checkedInAt?.toISOString() ?? now.toISOString(),
      },
    },
    { status: 200 },
  );
}
