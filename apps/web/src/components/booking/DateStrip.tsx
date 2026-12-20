"use client";

import React, { useMemo } from "react";
import { cn } from "@playos/ui";

export interface IstDateOption {
  isoDate: string;
  primaryLabel: string;
  secondaryLabel: string;
}

const IST_FORMAT_ISO = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const IST_WEEKDAY_DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
});

const IST_DAY_MONTH = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
});

/**
 * Computes `days` consecutive calendar dates strictly in `Asia/Kolkata` (IST, UTC+05:30).
 */
export function buildIstDateStrip(
  now: Date = new Date(),
  days = 7,
): IstDateOption[] {
  const todayIstIso = IST_FORMAT_ISO.format(now);
  const [yStr, mStr, dStr] = todayIstIso.split("-");
  const baseNoonUtcMs = Date.UTC(
    Number(yStr),
    Number(mStr) - 1,
    Number(dStr),
    6,
    0,
    0,
  );

  return Array.from({ length: days }, (_, index) => {
    const instant = new Date(baseNoonUtcMs + index * 24 * 60 * 60 * 1000);
    const isoDate = IST_FORMAT_ISO.format(instant);
    const dayMonth = IST_DAY_MONTH.format(instant);
    const weekdayDay = IST_WEEKDAY_DAY.format(instant);

    if (index === 0) {
      return {
        isoDate,
        primaryLabel: "Today",
        secondaryLabel: dayMonth,
      };
    }
    if (index === 1) {
      return {
        isoDate,
        primaryLabel: "Tomorrow",
        secondaryLabel: dayMonth,
      };
    }
    return {
      isoDate,
      primaryLabel: weekdayDay,
      secondaryLabel: dayMonth,
    };
  });
}

export interface DateStripProps {
  selectedDate: string;
  onSelectDate: (isoDate: string) => void;
  dates?: readonly IstDateOption[];
}

export function DateStrip({
  selectedDate,
  onSelectDate,
  dates,
}: DateStripProps) {
  const resolvedDates = useMemo(
    () => (dates && dates.length > 0 ? dates : buildIstDateStrip()),
    [dates],
  );

  return (
    <div
      role="group"
      aria-label="Select booking date in IST"
      className="sticky top-0 z-20 flex gap-2 overflow-x-auto bg-slate-50/95 py-2 backdrop-blur-sm"
    >
      {resolvedDates.map((option) => {
        const isActive = option.isoDate === selectedDate;
        return (
          <button
            key={option.isoDate}
            type="button"
            aria-pressed={isActive}
            data-date={option.isoDate}
            onClick={() => onSelectDate(option.isoDate)}
            className={cn(
              "flex min-h-[48px] min-w-[78px] shrink-0 flex-col items-center justify-center rounded-xl border px-3 py-1.5 text-center transition-colors",
              isActive
                ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50",
            )}
          >
            <span className="text-xs font-bold leading-tight">
              {option.primaryLabel}
            </span>
            <span
              className={cn(
                "text-[11px] leading-tight",
                isActive ? "text-emerald-50" : "text-slate-500",
              )}
            >
              {option.secondaryLabel}
            </span>
          </button>
        );
      })}
    </div>
  );
}
