import { NextResponse } from "next/server";
import { getDb } from "@playos/db";
import { createErrorEnvelope } from "@playos/validators";
import {
  InvalidSlotDateError,
  getCurrentIstDateString,
  getPublicVenueSlotMatrix,
} from "@/lib/availability/slot-matrix";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: { slug: string } },
) {
  const slug = context.params.slug?.trim();
  if (!slug) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Venue not found."),
      { status: 404 },
    );
  }

  const url = new URL(request.url);
  const dateParam = url.searchParams.get("date") ?? getCurrentIstDateString();
  const sportParam = url.searchParams.get("sport");

  try {
    const matrix = await getPublicVenueSlotMatrix({
      db: getDb(),
      slug,
      date: dateParam,
      sportSlug: sportParam,
    });

    if (!matrix) {
      return NextResponse.json(
        createErrorEnvelope("NOT_FOUND", "Venue not found."),
        { status: 404 },
      );
    }

    return NextResponse.json(matrix, { status: 200 });
  } catch (error) {
    if (error instanceof InvalidSlotDateError) {
      return NextResponse.json(
        createErrorEnvelope("INVALID_DATE", error.message),
        { status: 400 },
      );
    }
    throw error;
  }
}
