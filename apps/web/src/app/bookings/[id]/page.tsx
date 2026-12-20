import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import React from "react";
import {
  bookings,
  cities,
  courts,
  getDb,
  platformConfigs,
  serviceableLocalities,
  sportsCatalog,
  venues,
} from "@playos/db";
import { uuidSchema } from "@playos/validators";
import {
  BookingPassCard,
  type BookingPassData,
} from "@/components/booking/BookingPassCard";
import { authorizeVenueRecord } from "@/lib/auth/rbac";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";
import {
  buildBookingQrSvgMatrix,
  encodeBookingQrToken,
} from "@/lib/notifications/qr-ticket";

export const dynamic = "force-dynamic";

interface BookingPassPageProps {
  params: {
    id: string;
  };
}

export default async function BookingPassPage({ params }: BookingPassPageProps) {
  const parsedId = uuidSchema.safeParse(params.id);
  if (!parsedId.success) {
    notFound();
  }

  const cookieStore = cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token) : null;

  if (!session) {
    redirect(`/login?next=/bookings/${parsedId.data}`);
  }

  const db = getDb();
  const [[row], [cutoffCfg]] = await Promise.all([
    db
      .select({
        bookingId: bookings.id,
        bookingReference: bookings.bookingReference,
        bookingUserId: bookings.userId,
        status: bookings.status,
        slotDate: bookings.slotDate,
        startTime: bookings.startTime,
        endTime: bookings.endTime,
        basePricePaise: bookings.basePricePaise,
        platformFeePaise: bookings.platformFeePaise,
        totalPricePaise: bookings.totalPricePaise,
        checkInPin: bookings.checkInPin,
        checkedInAt: bookings.checkedInAt,
        courtId: courts.id,
        courtName: courts.name,
        venueId: venues.id,
        venueOwnerId: venues.ownerId,
        venueName: venues.name,
        venueSlug: venues.slug,
        venueAddress: venues.address,
        venueCancellationCutoffMinutes: venues.cancellationCutoffMinutes,
        sportDisplayName: sportsCatalog.displayName,
        localityName: serviceableLocalities.name,
        cityName: cities.name,
      })
      .from(bookings)
      .innerJoin(courts, eq(bookings.courtId, courts.id))
      .innerJoin(venues, eq(courts.venueId, venues.id))
      .innerJoin(sportsCatalog, eq(courts.sportId, sportsCatalog.id))
      .innerJoin(
        serviceableLocalities,
        eq(venues.localityId, serviceableLocalities.id),
      )
      .innerJoin(cities, eq(serviceableLocalities.cityId, cities.id))
      .where(eq(bookings.id, parsedId.data))
      .limit(1),
    db
      .select({ valueJson: platformConfigs.valueJson })
      .from(platformConfigs)
      .where(eq(platformConfigs.key, "default_cancellation_cutoff_minutes"))
      .limit(1),
  ]);

  if (!row) {
    notFound();
  }

  const isBookingOwner = row.bookingUserId === session.userId;
  const staffDecision = authorizeVenueRecord(
    session,
    { id: row.venueId, ownerId: row.venueOwnerId },
    { allowStaff: true },
  );

  if (!isBookingOwner && !staffDecision.allowed) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div
          role="alert"
          data-testid="booking-pass-forbidden"
          className="max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-sm"
        >
          <p className="text-xs font-bold uppercase tracking-wider text-red-600">
            403 Forbidden
          </p>
          <h1 className="mt-2 text-lg font-bold text-slate-900">
            Access Restricted
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Only the player who booked this slot or authorized venue staff can
            view this booking pass.
          </p>
          <Link
            href="/"
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Back to Home
          </Link>
        </div>
      </main>
    );
  }

  const normalizedStart = String(row.startTime).slice(0, 5);
  const normalizedEnd = String(row.endTime).slice(0, 5);
  const qrToken = encodeBookingQrToken({
    bookingId: row.bookingId,
    courtId: row.courtId,
    slotDate: String(row.slotDate),
    startTime: normalizedStart,
  });
  const qrMatrix = buildBookingQrSvgMatrix(qrToken);

  const passData: BookingPassData = {
    bookingId: row.bookingId,
    bookingReference: row.bookingReference,
    status: row.status,
    venueName: row.venueName,
    venueSlug: row.venueSlug,
    venueAddress: row.venueAddress,
    localityName: row.localityName,
    cityName: row.cityName,
    courtName: row.courtName,
    sportDisplayName: row.sportDisplayName,
    slotDate: String(row.slotDate),
    startTime: normalizedStart,
    endTime: normalizedEnd,
    basePricePaise: row.basePricePaise,
    platformFeePaise: row.platformFeePaise,
    totalPricePaise: row.totalPricePaise,
    checkInPin: row.checkInPin ?? "000000",
    qrMatrix,
    checkedInAt: row.checkedInAt ? row.checkedInAt.toISOString() : null,
    cancellationCutoffMinutes:
      row.venueCancellationCutoffMinutes ??
      (Number.isInteger(Number(cutoffCfg?.valueJson))
        ? Number(cutoffCfg?.valueJson)
        : null),
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <BookingPassCard pass={passData} />
      </div>
    </main>
  );
}
