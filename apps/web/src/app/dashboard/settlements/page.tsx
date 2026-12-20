import { asc, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import React from "react";
import { getDb, venues } from "@playos/db";
import {
  SettlementHistoryTable,
  type SettlementVenueOption,
} from "@/components/venue-os/SettlementHistoryTable";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

async function loadOwnerVenues(): Promise<{
  forbidden: boolean;
  venuesList: SettlementVenueOption[];
}> {
  try {
    const cookieStore = cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = token ? await verifySessionToken(token) : null;

    if (!session) {
      return { forbidden: false, venuesList: [] };
    }

    if (session.role !== "venue_owner" && session.role !== "admin") {
      return { forbidden: true, venuesList: [] };
    }

    const db = getDb();
    const query = db
      .select({ id: venues.id, name: venues.name, slug: venues.slug })
      .from(venues);

    const rows =
      session.role === "admin"
        ? await query.orderBy(asc(venues.name))
        : await query
            .where(eq(venues.ownerId, session.userId))
            .orderBy(asc(venues.name));

    return { forbidden: false, venuesList: rows };
  } catch {
    return { forbidden: false, venuesList: [] };
  }
}

export default async function DashboardSettlementsPage() {
  const { forbidden, venuesList } = await loadOwnerVenues();

  if (forbidden) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700"
      >
        <p className="font-bold">403 Forbidden</p>
        <p className="mt-1">
          Financial settlements and commission audits are restricted to venue
          owners and admins.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Settlements &amp; Commission Audit
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Track live payable balances, 0% direct-link earnings, 100% refunds,
          and automated T+1 RazorpayX payouts.
        </p>
      </div>

      <SettlementHistoryTable initialVenues={venuesList} showSummaryCards />
    </div>
  );
}
