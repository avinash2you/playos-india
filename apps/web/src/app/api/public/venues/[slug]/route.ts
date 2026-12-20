import { NextResponse } from "next/server";
import { getDb } from "@playos/db";
import { createErrorEnvelope } from "@playos/validators";
import { getPublicVenueBySlug } from "@/lib/availability/slot-matrix";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: { slug: string } },
) {
  const slug = context.params.slug?.trim();
  if (!slug) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Venue not found."),
      { status: 404 },
    );
  }

  const data = await getPublicVenueBySlug(getDb(), slug);
  if (!data) {
    return NextResponse.json(
      createErrorEnvelope("NOT_FOUND", "Venue not found."),
      { status: 404 },
    );
  }

  return NextResponse.json(data, { status: 200 });
}
