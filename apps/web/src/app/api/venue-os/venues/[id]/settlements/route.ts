import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  bookings,
  courts,
  getDb,
  ledgerAccounts,
  ledgerEntries,
  venues,
  venueSettlements,
} from "@playos/db";
import { createErrorEnvelope, uuidSchema } from "@playos/validators";
import { authorizeVenueRecord, requireApiSession } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

interface SettlementCursorPayload {
  createdAt: string;
  id: string;
}

function encodeCursor(item: { createdAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: item.createdAt.toISOString(),
      id: item.id,
    } satisfies SettlementCursorPayload),
    "utf8",
  ).toString("base64url");
}

function decodeCursor(raw: string): { createdAt: Date; id: string } | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as Partial<SettlementCursorPayload>;
    if (!parsed.createdAt || !parsed.id) {
      return null;
    }
    const d = new Date(parsed.createdAt);
    if (Number.isNaN(d.getTime()) || !uuidSchema.safeParse(parsed.id).success) {
      return null;
    }
    return { createdAt: d, id: parsed.id };
  } catch {
    return null;
  }
}

export async function GET(
  request: Request,
  context: { params: { id: string } },
) {
  // Explicitly disallow `venue_staff` and `player` — strictly `venue_owner` and `admin`.
  const auth = await requireApiSession(request, {
    allowedRoles: ["venue_owner", "admin"],
  });
  if (!auth.ok) {
    return auth.response;
  }

  const parsedVenueId = uuidSchema.safeParse(context.params.id);
  if (!parsedVenueId.success) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Venue id must be a valid UUID."),
      { status: 400 },
    );
  }

  const url = new URL(request.url);
  const rawLimit = url.searchParams.get("limit");
  const parsedLimit = rawLimit ? Number(rawLimit) : DEFAULT_LIMIT;
  if (
    !Number.isInteger(parsedLimit) ||
    parsedLimit < 1 ||
    parsedLimit > MAX_LIMIT
  ) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        `limit must be an integer between 1 and ${MAX_LIMIT}.`,
      ),
      { status: 400 },
    );
  }

  const rawCursor = url.searchParams.get("cursor");
  const decodedCursor = rawCursor ? decodeCursor(rawCursor.trim()) : null;
  if (rawCursor && !decodedCursor) {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Invalid pagination cursor."),
      { status: 400 },
    );
  }

  const db = getDb();
  const [venue] = await db
    .select({
      id: venues.id,
      ownerId: venues.ownerId,
      name: venues.name,
      slug: venues.slug,
    })
    .from(venues)
    .where(eq(venues.id, parsedVenueId.data))
    .limit(1);

  if (!venue) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Venue not found."),
      { status: 404 },
    );
  }

  const access = authorizeVenueRecord(auth.session, venue);
  if (!access.allowed) {
    return NextResponse.json(createErrorEnvelope(access.code, access.message), {
      status: access.status,
    });
  }

  const [venuePayableAccount] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.venueId, venue.id),
        eq(ledgerAccounts.accountType, "venue_payable"),
      ),
    )
    .limit(1);

  const [ledgerBalanceRow, bookingTotalsRows, settlementTotalsRow, settlementRows] =
    await Promise.all([
      venuePayableAccount
        ? db
            .select({
              balancePaise: sql<number>`COALESCE(SUM(CASE WHEN ${ledgerEntries.entryType} = 'credit' THEN ${ledgerEntries.amountPaise} ELSE -${ledgerEntries.amountPaise} END), 0)`,
            })
            .from(ledgerEntries)
            .where(eq(ledgerEntries.accountId, venuePayableAccount.id))
            .then((rows) => Number(rows[0]?.balancePaise ?? 0))
        : Promise.resolve(0),
      db
        .select({
          bookingSource: bookings.bookingSource,
          status: bookings.status,
          baseTotalPaise: sql<number>`COALESCE(SUM(${bookings.basePricePaise}), 0)`,
          feeTotalPaise: sql<number>`COALESCE(SUM(${bookings.platformFeePaise}), 0)`,
          grossTotalPaise: sql<number>`COALESCE(SUM(${bookings.totalPricePaise}), 0)`,
        })
        .from(bookings)
        .innerJoin(courts, eq(bookings.courtId, courts.id))
        .where(
          and(
            eq(courts.venueId, venue.id),
            inArray(bookings.status, ["confirmed", "checked_in", "cancelled"]),
          ),
        )
        .groupBy(bookings.bookingSource, bookings.status),
      db
        .select({
          totalSettledPaise: sql<number>`COALESCE(SUM(${venueSettlements.amountPaise}), 0)`,
        })
        .from(venueSettlements)
        .where(
          and(
            eq(venueSettlements.venueId, venue.id),
            eq(venueSettlements.status, "settled"),
          ),
        )
        .then((rows) => Number(rows[0]?.totalSettledPaise ?? 0)),
      db
        .select({
          id: venueSettlements.id,
          payoutReference: venueSettlements.payoutReference,
          settlementDate: venueSettlements.settlementDate,
          amountPaise: venueSettlements.amountPaise,
          status: venueSettlements.status,
          razorpayxPayoutId: venueSettlements.razorpayxPayoutId,
          createdAt: venueSettlements.createdAt,
        })
        .from(venueSettlements)
        .where(
          decodedCursor
            ? and(
                eq(venueSettlements.venueId, venue.id),
                or(
                  lt(venueSettlements.createdAt, decodedCursor.createdAt),
                  and(
                    eq(venueSettlements.createdAt, decodedCursor.createdAt),
                    lt(venueSettlements.id, decodedCursor.id),
                  ),
                ),
              )
            : eq(venueSettlements.venueId, venue.id),
        )
        .orderBy(desc(venueSettlements.createdAt), desc(venueSettlements.id))
        .limit(parsedLimit + 1),
    ]);

  let directLinkRevenuePaise = 0;
  let marketplaceGrossRevenuePaise = 0;
  let marketplaceCommissionPaise = 0;
  let totalRefundsPaise = 0;

  for (const row of bookingTotalsRows) {
    const baseSum = Number(row.baseTotalPaise ?? 0);
    const feeSum = Number(row.feeTotalPaise ?? 0);
    const grossSum = Number(row.grossTotalPaise ?? 0);

    if (row.status === "cancelled") {
      totalRefundsPaise += grossSum;
      continue;
    }

    if (row.bookingSource === "direct_link" || row.bookingSource === "walk_in") {
      directLinkRevenuePaise += baseSum;
    } else if (row.bookingSource === "marketplace") {
      marketplaceGrossRevenuePaise += grossSum;
      marketplaceCommissionPaise += feeSum;
    }
  }

  const hasMore = settlementRows.length > parsedLimit;
  const pageItems = hasMore
    ? settlementRows.slice(0, parsedLimit)
    : settlementRows;
  const lastItem = pageItems[pageItems.length - 1];
  const nextCursor =
    hasMore && lastItem
      ? encodeCursor({ createdAt: lastItem.createdAt, id: lastItem.id })
      : null;

  return NextResponse.json(
    {
      venue: { id: venue.id, name: venue.name, slug: venue.slug },
      ledgerBalancePaise: ledgerBalanceRow,
      summary: {
        directLinkRevenuePaise,
        marketplaceGrossRevenuePaise,
        marketplaceCommissionPaise,
        totalRefundsPaise,
        totalSettledPaise: settlementTotalsRow,
      },
      settlements: pageItems.map((item) => ({
        id: item.id,
        payoutReference: item.payoutReference,
        settlementDate: String(item.settlementDate),
        amountPaise: item.amountPaise,
        status: item.status,
        razorpayxPayoutId: item.razorpayxPayoutId,
        createdAt: item.createdAt.toISOString(),
      })),
      nextCursor,
    },
    { status: 200 },
  );
}
