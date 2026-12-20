import { eq } from "drizzle-orm";
import { bookings, courts, getDb, users, venues } from "@playos/db";
import { encodeBookingQrToken } from "./qr-ticket";
import { dispatchAndLogBookingTicket } from "./whatsapp";

export interface BookingTicketDispatchPayload {
  bookingId: string;
  courtId: string;
  slotDate: string;
  startTime: string;
  userId: string;
}

/**
 * Post-commit hook invoked after booking confirmation (webhook or walk-in).
 * Generates a signed QR token and dispatches + logs the WhatsApp pass.
 */
export async function dispatchBookingConfirmationAsync(
  payload: BookingTicketDispatchPayload,
): Promise<void> {
  const db = getDb();
  const [record] = await db
    .select({
      bookingId: bookings.id,
      bookingReference: bookings.bookingReference,
      checkInPin: bookings.checkInPin,
      slotDate: bookings.slotDate,
      startTime: bookings.startTime,
      courtId: courts.id,
      courtName: courts.name,
      venueName: venues.name,
      recipientPhone: users.phone,
    })
    .from(bookings)
    .innerJoin(courts, eq(bookings.courtId, courts.id))
    .innerJoin(venues, eq(courts.venueId, venues.id))
    .innerJoin(users, eq(bookings.userId, users.id))
    .where(eq(bookings.id, payload.bookingId))
    .limit(1);

  if (!record) {
    return;
  }

  const qrToken = encodeBookingQrToken({
    bookingId: record.bookingId,
    courtId: record.courtId,
    slotDate: record.slotDate,
    startTime: record.startTime,
  });

  await dispatchAndLogBookingTicket({
    db,
    bookingId: record.bookingId,
    recipientPhone: record.recipientPhone,
    bookingReference: record.bookingReference,
    venueName: record.venueName,
    courtName: record.courtName,
    slotDate: record.slotDate,
    startTime: record.startTime.slice(0, 5),
    checkInPin: record.checkInPin ?? "000000",
    qrToken,
  });
}
