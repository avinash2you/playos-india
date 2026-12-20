import type { Metadata } from "next";
import { notFound } from "next/navigation";
import React from "react";
import { getDb } from "@playos/db";
import { APP_ASSETS } from "@playos/ui";
import { VenueHero } from "@/components/booking/VenueHero";
import { SlotBookingClient } from "@/components/booking/SlotBookingClient";
import { getPublicVenueBySlug } from "@/lib/availability/slot-matrix";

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
            initialCourts={data.courts}
          />
        </section>
      </div>
    </main>
  );
}
