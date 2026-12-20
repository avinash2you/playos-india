import { asc, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import React from "react";
import { getDb, venues } from "@playos/db";
import {
  LiveCourtGrid,
  type LiveGridVenueSummary,
} from "@/components/venue-os/LiveCourtGrid";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";
import { getCurrentIstDateString } from "@/lib/availability/slot-matrix";

export const dynamic = "force-dynamic";

async function loadInitialVenues(): Promise<LiveGridVenueSummary[]> {
  try {
    const cookieStore = cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session) {
      return [];
    }

    const db = getDb();
    const query = db
      .select({ id: venues.id, name: venues.name, slug: venues.slug })
      .from(venues);

    if (session.role === "admin") {
      return await query.orderBy(asc(venues.name));
    }

    return await query
      .where(eq(venues.ownerId, session.userId))
      .orderBy(asc(venues.name));
  } catch {
    return [];
  }
}

export default async function DashboardGridPage() {
  const initialVenues = await loadInitialVenues();
  const todayIst = getCurrentIstDateString();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Live Receptionist Schedule
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Auto-synced court grid for online holds, bookings, and 1-tap walk-ins.
        </p>
      </div>

      <LiveCourtGrid initialVenues={initialVenues} initialDate={todayIst} />
    </div>
  );
}
