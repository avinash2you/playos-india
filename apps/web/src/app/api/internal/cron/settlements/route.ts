import { NextResponse } from "next/server";
import { getDb } from "@playos/db";
import { createErrorEnvelope, isValidCalendarDate } from "@playos/validators";
import { verifyCronBearerToken } from "@/lib/bookings/expire-holds";
import { runT1SettlementBatch } from "@/lib/settlements/t1-payout";

export const dynamic = "force-dynamic";

async function handleSettlementCron(request: Request) {
  if (!verifyCronBearerToken(request)) {
    return NextResponse.json(
      createErrorEnvelope(
        "UNAUTHORIZED",
        "Invalid or missing cron bearer token.",
      ),
      { status: 401 },
    );
  }

  const url = new URL(request.url);
  const rawDate = url.searchParams.get("date");
  if (rawDate && !isValidCalendarDate(rawDate.trim())) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "date query parameter must be YYYY-MM-DD.",
      ),
      { status: 400 },
    );
  }

  const summary = await runT1SettlementBatch(getDb(), {
    settlementDate: rawDate?.trim(),
  });

  return NextResponse.json(summary, { status: 200 });
}

export async function POST(request: Request) {
  return handleSettlementCron(request);
}

export async function GET(request: Request) {
  return handleSettlementCron(request);
}
