"use client";

import Image from "next/image";
import React from "react";
import { APP_ASSETS, Badge, cn, formatInrFromPaise } from "@playos/ui";
import type {
  PublicCourtWithSlots,
  PublicSlotDTO,
} from "@/lib/availability/slot-matrix";

export interface SelectedCourtSlot {
  court: PublicCourtWithSlots;
  slot: PublicSlotDTO;
}

export interface SlotGridProps {
  courts: readonly PublicCourtWithSlots[];
  loading?: boolean;
  errorMessage?: string | null;
  selectedSlot?: { courtId: string; startTime: string } | null;
  onSelectSlot: (selection: SelectedCourtSlot) => void;
}

/**
 * Formats 24-hour `HH:mm` IST slot start time into readable 12-hour IST label (e.g., `6:00 PM`).
 */
export function formatIstTimeLabel(hhMm: string): string {
  const [hoursStr, minutesStr] = hhMm.split(":");
  const hours = Number(hoursStr);
  const minutes = Number(minutesStr);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) {
    return hhMm;
  }
  const period = hours >= 12 ? "PM" : "AM";
  const twelveHour = hours % 12 === 0 ? 12 : hours % 12;
  return `${twelveHour}:${minutes.toString().padStart(2, "0")} ${period}`;
}

export function SlotGrid({
  courts,
  loading = false,
  errorMessage = null,
  selectedSlot = null,
  onSelectSlot,
}: SlotGridProps) {
  if (loading) {
    return (
      <div
        role="status"
        aria-label="Loading live slot availability"
        className="space-y-4"
      >
        {[1, 2].map((skeleton) => (
          <div
            key={skeleton}
            className="animate-pulse rounded-2xl border border-slate-200 bg-white p-4"
          >
            <div className="h-5 w-40 rounded bg-slate-200" />
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {[1, 2, 3, 4].map((cell) => (
                <div key={cell} className="h-14 rounded-xl bg-slate-100" />
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (errorMessage) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
      >
        {errorMessage}
      </div>
    );
  }

  const totalSlots = courts.reduce((sum, court) => sum + court.slots.length, 0);

  if (courts.length === 0 || totalSlots === 0) {
    return (
      <div
        data-testid="slots-empty-state"
        className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center"
      >
        <Image
          src={APP_ASSETS.emptyStates.noBookings}
          alt="No slots available"
          width={220}
          height={165}
          className="mb-4 rounded-xl object-contain"
        />
        <p className="text-base font-semibold text-slate-900">
          No slots available for this selection
        </p>
        <p className="mt-1 text-sm text-slate-500">
          Try another date or sport filter above to see open courts.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {courts.map((court) => (
        <section
          key={court.id}
          aria-label={court.name}
          className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {court.name}
              </h3>
              <p className="text-xs text-slate-500">
                {court.sportDisplayName} · {court.surfaceType}
              </p>
            </div>
            <Badge variant="secondary">
              {court.slots.filter((s) => s.status === "available").length} open
            </Badge>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {court.slots.map((slot) => {
              const isSelected =
                selectedSlot?.courtId === court.id &&
                selectedSlot?.startTime === slot.startTime;
              const isDisabled = slot.status !== "available";
              const timeLabel = formatIstTimeLabel(slot.startTime);

              return (
                <button
                  key={`${court.id}-${slot.startTime}`}
                  type="button"
                  disabled={isDisabled}
                  data-status={slot.status}
                  onClick={() => {
                    if (!isDisabled) {
                      onSelectSlot({ court, slot });
                    }
                  }}
                  className={cn(
                    "flex min-h-[58px] flex-col items-start justify-between rounded-xl border px-3 py-2 text-left transition-all",
                    slot.status === "available" &&
                      !isSelected &&
                      "border-emerald-500/60 bg-emerald-50/50 text-slate-900 hover:border-emerald-600 hover:bg-emerald-50",
                    slot.status === "available" &&
                      isSelected &&
                      "border-emerald-700 bg-emerald-600 text-white shadow-sm",
                    slot.status === "held" &&
                      "cursor-not-allowed border-amber-300 bg-amber-50 text-amber-900",
                    slot.status === "booked" &&
                      "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span
                      className={cn(
                        "text-xs font-bold",
                        slot.status === "booked" && "line-through",
                      )}
                    >
                      {timeLabel}
                    </span>

                    {slot.status === "held" ? (
                      <Badge variant="held" className="px-1.5 py-0 text-[10px]">
                        Held
                      </Badge>
                    ) : slot.status === "booked" ? (
                      <span className="text-[10px] font-medium text-slate-400">
                        Booked
                      </span>
                    ) : null}
                  </div>

                  <span
                    className={cn(
                      "mt-1 text-sm font-semibold tabular-nums",
                      slot.status === "available" && isSelected
                        ? "text-white"
                        : slot.status === "available"
                          ? "text-emerald-800"
                          : "",
                    )}
                  >
                    {formatInrFromPaise(slot.pricePaise)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
