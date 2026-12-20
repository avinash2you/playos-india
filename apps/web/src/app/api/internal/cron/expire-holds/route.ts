import { NextResponse } from "next/server";
import { getDb } from "@playos/db";
import { createErrorEnvelope } from "@playos/validators";
import {
  expireOrphanedPendingHolds,
  verifyCronBearerToken,
} from "@/lib/bookings/expire-holds";

export const dynamic = "force-dynamic";

async function handleExpireHolds(request: Request) {
  if (!verifyCronBearerToken(request)) {
    return NextResponse.json(
      createErrorEnvelope("UNAUTHORIZED", "Invalid or missing cron bearer token."),
      { status: 401 },
    );
  }

  const result = await expireOrphanedPendingHolds(getDb());
  return NextResponse.json(result, { status: 200 });
}

export async function POST(request: Request) {
  return handleExpireHolds(request);
}

export async function GET(request: Request) {
  return handleExpireHolds(request);
}
