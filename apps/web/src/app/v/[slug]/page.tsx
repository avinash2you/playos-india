import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import React from "react";
import { getDb } from "@playos/db";
import { APP_ASSETS } from "@playos/ui";
import { VenueHero } from "@/components/booking/VenueHero";
import { SlotBookingClient } from "@/components/booking/SlotBookingClient";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";
import { getPublicVenueBySlug } from "@/lib/availability/slot-matrix";

async function readOptionalSessionUser(): Promise<{
  id: string;
  phone: string;
} | null> {
  try {
    const cookieStore = cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!token || !process.env.SESSION_SECRET) {
      return null;
    }
    const payload = await verifySessionToken(token);
    if (!payload) {
      return null;
    }
    return {
      id: payload.userId,
      phone: payload.phone,
    };
  } catch {
    return null;
  }
}

export const dynamic = "force-dynamic";

interface BrandedVenuePageProps {
  params: {
    slug: string;
  };
}

export async function generateMetadata({
  params,
}: BrandedVenuePageProps): Promise<Metadata> {
  const data = await getPublicVenueBySlug(getDb(), params.slug);
  if (!data) {
    return {
      title: "Venue Not Found | PlayOS India",
      description: "The requested sports venue could not be found.",
    };
  }

  const sportList = Array.from(
    new Set(data.courts.map((c) => c.sportDisplayName)),
  ).join(", ");
  const title = `${data.venue.name} (${data.venue.localityName}) — Book Direct at 0% Fee | PlayOS India`;
  const description = sportList
    ? `Book ${sportList} courts instantly at ${data.venue.name}, ${data.venue.address}. 0% direct booking fee with instant WhatsApp QR pass.`
    : `Book courts instantly at ${data.venue.name}, ${data.venue.address}. 0% direct booking fee.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      images: [
        {
          url: APP_ASSETS.og.whatsappVenueShare,
          width: 1200,
          height: 630,
          alt: `${data.venue.name} — PlayOS India`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [APP_ASSETS.og.whatsappVenueShare],
    },
  };
}

export default async function BrandedVenuePage({
  params,
}: BrandedVenuePageProps) {
  const data = await getPublicVenueBySlug(getDb(), params.slug);
  if (!data) {
    notFound();
  }

  const initialUser = await readOptionalSessionUser();
  const razorpayKeyId =
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim() ??
    (process.env.RAZORPAY_KEY_ID?.trim().startsWith("rzp_")
      ? process.env.RAZORPAY_KEY_ID.trim()
      : "");

  const uniqueSportNames = Array.from(
    new Set(data.courts.map((court) => court.sportDisplayName)),
  );
  const primarySportAssetKey = data.courts[0]?.fallbackAssetKey ?? "badminton";

  return (
    <main className="min-h-screen bg-slate-50 pb-16">
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-4 sm:px-6 sm:py-6">
        <VenueHero
          venue={data.venue}
          primarySportAssetKey={primarySportAssetKey}
          sportNames={uniqueSportNames}
        />

        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">
              Select Court & Slot
            </h2>
            <span className="text-xs font-medium text-slate-500">
              All times in IST
            </span>
          </div>
          <SlotBookingClient
            venueSlug={data.venue.slug}
            venueName={data.venue.name}
            initialCourts={data.courts}
            initialUser={initialUser}
            razorpayKeyId={razorpayKeyId}
          />
        </section>
      </div>
    </main>
  );
}
