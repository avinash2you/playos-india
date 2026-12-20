"use client";

import Image from "next/image";
import React from "react";
import { cn, resolveAssetByKey } from "@playos/ui";

export interface VenueSportFilterOption {
  slug: string;
  displayName: string;
  sportAssetKey: string;
}

export interface SportSelectorProps {
  sports: readonly VenueSportFilterOption[];
  selectedSportSlug: string | null;
  onSelectSport: (slug: string | null) => void;
  allowAll?: boolean;
}

export function SportSelector({
  sports,
  selectedSportSlug,
  onSelectSport,
  allowAll = true,
}: SportSelectorProps) {
  if (sports.length === 0) {
    return null;
  }

  return (
    <div
      role="group"
      aria-label="Filter by sport"
      className="flex gap-2 overflow-x-auto pb-1"
    >
      {allowAll && sports.length > 1 ? (
        <button
          type="button"
          aria-pressed={selectedSportSlug === null}
          onClick={() => onSelectSport(null)}
          className={cn(
            "inline-flex min-h-[44px] shrink-0 items-center rounded-full border px-4 py-2 text-sm font-semibold transition-colors",
            selectedSportSlug === null
              ? "border-emerald-600 bg-emerald-600 text-white"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
          )}
        >
          All Sports
        </button>
      ) : null}

      {sports.map((sport) => {
        const isActive = selectedSportSlug === sport.slug;
        const thumbSrc = resolveAssetByKey(sport.sportAssetKey, "sport");

        return (
          <button
            key={sport.slug}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelectSport(sport.slug)}
            className={cn(
              "inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors",
              isActive
                ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50",
            )}
          >
            <Image
              src={thumbSrc}
              alt={sport.displayName}
              width={24}
              height={24}
              className="h-6 w-6 rounded-full object-cover"
            />
            <span>{sport.displayName}</span>
          </button>
        );
      })}
    </div>
  );
}
