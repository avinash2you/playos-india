import Image from "next/image";
import React from "react";
import { Badge, resolveAssetByKey } from "@playos/ui";
import type { PublicVenueSummary } from "@/lib/availability/slot-matrix";

export interface VenueHeroProps {
  venue: PublicVenueSummary;
  primarySportAssetKey: string;
  sportNames: readonly string[];
}

export function VenueHero({
  venue,
  primarySportAssetKey,
  sportNames,
}: VenueHeroProps) {
  const heroImagePath = resolveAssetByKey(primarySportAssetKey);

  return (
    <section
      aria-label={`${venue.name} hero`}
      className="relative overflow-hidden rounded-2xl bg-[#0F172A] shadow-md"
    >
      <div className="relative aspect-[3/2] w-full sm:aspect-[21/9]">
        <Image
          src={heroImagePath}
          alt={venue.name}
          fill
          priority
          className="object-cover"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#0F172A] via-[#0F172A]/80 to-[#0F172A]/25"
        />

        <div className="relative z-10 flex h-full flex-col justify-between p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="bg-slate-900/85 text-slate-100 backdrop-blur-sm"
            >
              {venue.localityName}, {venue.cityName}
            </Badge>
            <Badge
              variant="verified"
              className="bg-emerald-600 text-white shadow-sm"
            >
              0% Direct Booking Fee
            </Badge>
          </div>

          <div className="space-y-2 text-white">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              {venue.name}
            </h1>
            <p className="text-sm text-slate-200 sm:text-base">
              {venue.address}
            </p>
            {sportNames.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {sportNames.map((sport) => (
                  <span
                    key={sport}
                    className="rounded-md bg-white/15 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-sm"
                  >
                    {sport}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
