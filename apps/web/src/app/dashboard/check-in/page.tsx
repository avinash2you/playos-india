import { and, asc, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import React from "react";
import { courts, getDb, sportsCatalog, venues } from "@playos/db";
import {
  QrCheckInScanner,
  type CheckInCourtOption,
} from "@/components/venue-os/QrCheckInScanner";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

async function loadOperatorCourts(): Promise<CheckInCourtOption[]> {
  try {
    const cookieStore = cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session) {
      return [];
    }

    const db = getDb();
    const baseQuery = db
      .select({
        id: courts.id,
        name: courts.name,
        venueId: venues.id,
        venueName: venues.name,
        sportDisplayName: sportsCatalog.displayName,
      })
      .from(courts)
      .innerJoin(venues, eq(courts.venueId, venues.id))
      .innerJoin(sportsCatalog, eq(courts.sportId, sportsCatalog.id));

    if (session.role === "admin") {
      return await baseQuery
        .where(eq(courts.isActive, true))
        .orderBy(asc(venues.name), asc(courts.name));
    }

    return await baseQuery
      .where(and(eq(courts.isActive, true), eq(venues.ownerId, session.userId)))
      .orderBy(asc(venues.name), asc(courts.name));
  } catch {
    return [];
  }
}

export default async function DashboardCheckInPage() {
  const initialCourts = await loadOperatorCourts();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Player QR & PIN Check-In
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Scan player QR passes or enter offline 6-digit booking PINs at the
          court desk.
        </p>
      </div>

      <QrCheckInScanner initialCourts={initialCourts} />
    </div>
  );
}
