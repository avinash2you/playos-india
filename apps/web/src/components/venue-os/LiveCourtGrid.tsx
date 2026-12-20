"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, cn, formatInrFromPaise } from "@playos/ui";
import { apiErrorEnvelopeSchema } from "@playos/validators";
import { WalkInDialog, type WalkInDialogTarget } from "./WalkInDialog";

function getClientIstDateString(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export interface DeskGridSlotView {
  startTime: string;
  endTime: string;
  pricePaise: number;
  status: "available" | "held" | "confirmed" | "checked_in";
  bookingId: string | null;
  bookingReference: string | null;
  bookingSource: string | null;
  customerPhone: string | null;
  customerName: string | null;
  checkedInAt: string | null;
  holdUserId: string | null;
}

export interface DeskCourtGridView {
  courtId: string;
  courtName: string;
  surfaceType: string;
  sportSlug: string;
  sportDisplayName: string;
  slots: DeskGridSlotView[];
}

export interface LiveGridVenueSummary {
  id: string;
  name: string;
  slug: string;
}

export interface LiveCourtGridProps {
  initialVenues?: readonly LiveGridVenueSummary[];
  initialDate?: string;
  pollIntervalMs?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 10_000;

function formatTime12h(hhMm: string): string {
  const [hStr, mStr] = hhMm.slice(0, 5).split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m)) {
    return hhMm;
  }
  const suffix = h >= 12 ? "PM" : "AM";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}:${m.toString().padStart(2, "0")} ${suffix}`;
}

function getSlotVisualMeta(slot: DeskGridSlotView): {
  visualState:
    | "available"
    | "held"
    | "confirmed-online"
    | "walk-in"
    | "checked-in";
  badgeText: string;
  className: string;
} {
  if (slot.status === "checked_in") {
    return {
      visualState: "checked-in",
      badgeText: "✓ Checked In",
      className:
        "border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700",
    };
  }
  if (slot.status === "confirmed" && slot.bookingSource === "walk_in") {
    return {
      visualState: "walk-in",
      badgeText: "Walk-In",
      className: "border-sky-400 bg-sky-100 text-sky-950",
    };
  }
  if (slot.status === "confirmed") {
    return {
      visualState: "confirmed-online",
      badgeText: "Online",
      className: "border-slate-700 bg-slate-800 text-white",
    };
  }
  if (slot.status === "held") {
    return {
      visualState: "held",
      badgeText: "Online Hold",
      className: "animate-pulse border-amber-400 bg-amber-50 text-amber-900",
    };
  }
  return {
    visualState: "available",
    badgeText: "Available",
    className:
      "border-emerald-400 bg-emerald-50/70 text-emerald-950 hover:border-emerald-600 hover:bg-emerald-100",
  };
}

export function LiveCourtGrid({
  initialVenues,
  initialDate,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}: LiveCourtGridProps) {
  const [venues, setVenues] = useState<LiveGridVenueSummary[]>(() =>
    initialVenues ? [...initialVenues] : [],
  );
  const [selectedVenueId, setSelectedVenueId] = useState<string>(
    initialVenues?.[0]?.id ?? "",
  );
  const [selectedDate, setSelectedDate] = useState<string>(
    initialDate ?? getClientIstDateString(),
  );
  const [courts, setCourts] = useState<DeskCourtGridView[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastSyncedLabel, setLastSyncedLabel] = useState<string>("Syncing...");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflictToast, setConflictToast] = useState<string | null>(null);

  const [walkInTarget, setWalkInTarget] = useState<WalkInDialogTarget | null>(
    null,
  );
  const [walkInOpen, setWalkInOpen] = useState(false);

  // Load venues if not supplied via SSR props.
  useEffect(() => {
    if (initialVenues && initialVenues.length > 0) {
      return;
    }
    let active = true;
    async function loadVenues() {
      try {
        const res = await fetch("/api/venue-os/venues");
        if (!res.ok) {
          return;
        }
        const body = (await res.json()) as { venues?: LiveGridVenueSummary[] };
        if (!active) {
          return;
        }
        const list = body.venues ?? [];
        setVenues(list);
        if (list[0]?.id) {
          setSelectedVenueId(list[0].id);
        }
      } catch {
        // Ignored; error state handled by grid loader if no venue selected.
      }
    }
    void loadVenues();
    return () => {
      active = false;
    };
  }, [initialVenues]);

  const fetchGrid = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!selectedVenueId) {
        setInitialLoading(false);
        return;
      }
      const silent = options?.silent ?? false;
      if (!silent) {
        setIsRefreshing(true);
      }

      try {
        const res = await fetch(
          `/api/venue-os/venues/${encodeURIComponent(selectedVenueId)}/grid?date=${encodeURIComponent(selectedDate)}`,
        );
        const body = (await res.json()) as {
          courts?: DeskCourtGridView[];
          error?: unknown;
        };

        if (!res.ok) {
          const parsedErr = apiErrorEnvelopeSchema.safeParse(body);
          setErrorMessage(
            parsedErr.success
              ? parsedErr.data.error.message
              : "Failed to load live desk grid.",
          );
          return;
        }

        setErrorMessage(null);
        setCourts(body.courts ?? []);
        setLastSyncedLabel(
          new Date().toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          }),
        );
      } catch {
        if (!silent) {
          setErrorMessage("Network error syncing live court schedule.");
        }
      } finally {
        setInitialLoading(false);
        setIsRefreshing(false);
      }
    },
    [selectedVenueId, selectedDate],
  );

  // Fetch when venue/date changes.
  useEffect(() => {
    void fetchGrid({ silent: false });
  }, [fetchGrid]);

  // Background 10-second live auto-polling preserving scroll position.
  useEffect(() => {
    if (!selectedVenueId || pollIntervalMs <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchGrid({ silent: true });
    }, pollIntervalMs);

    return () => {
      window.clearInterval(timer);
    };
  }, [selectedVenueId, pollIntervalMs, fetchGrid]);

  function handleSlotClick(court: DeskCourtGridView, slot: DeskGridSlotView) {
    if (slot.status === "available") {
      setConflictToast(null);
      setWalkInTarget({
        courtId: court.courtId,
        courtName: court.courtName,
        sportDisplayName: court.sportDisplayName,
        slotDate: selectedDate,
        startTime: slot.startTime,
        endTime: slot.endTime,
        pricePaise: slot.pricePaise,
      });
      setWalkInOpen(true);
      return;
    }

    if (slot.status === "held") {
      setConflictToast(
        `${court.courtName} (${formatTime12h(slot.startTime)}) is currently held by an online checkout.`,
      );
      void fetchGrid({ silent: true });
    }
  }

  return (
    <div className="space-y-4">
      {/* Sticky Controls Bar */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-sm backdrop-blur">
        <div className="flex flex-wrap items-center gap-3">
          {venues.length > 0 && (
            <select
              aria-label="Select Venue"
              value={selectedVenueId}
              onChange={(e) => setSelectedVenueId(e.target.value)}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
            >
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}

          <input
            type="date"
            aria-label="Schedule date (IST)"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold tabular-nums text-slate-900"
          />
        </div>

        <div className="flex items-center gap-2.5">
          <Badge
            variant="secondary"
            data-testid="last-synced-pill"
            className="border-slate-200 bg-slate-100 px-3 py-1 text-xs font-medium tabular-nums text-slate-700"
          >
            Last synced: {lastSyncedLabel}
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRefreshing}
            onClick={() => void fetchGrid({ silent: false })}
            className="min-h-[44px]"
          >
            {isRefreshing ? "Syncing..." : "Refresh"}
          </Button>
        </div>
      </div>

      {/* Status Legend */}
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400 bg-emerald-50 px-2.5 py-1 text-emerald-900">
          Available (1-Tap Walk-In)
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400 bg-amber-50 px-2.5 py-1 text-amber-900">
          Online Hold
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-white">
          Confirmed Online
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400 bg-sky-100 px-2.5 py-1 text-sky-950">
          Walk-In
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-700 bg-emerald-600 px-2.5 py-1 text-white">
          ✓ Checked-In
        </span>
      </div>

      {conflictToast && (
        <div
          role="alert"
          data-testid="grid-conflict-toast"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
        >
          {conflictToast}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {errorMessage}
        </div>
      )}

      {initialLoading ? (
        <div className="space-y-4">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-32 animate-pulse rounded-2xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : courts.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          No courts or pricing rules configured for this venue on {selectedDate}.
        </div>
      ) : (
        <div className="space-y-4">
          {courts.map((court) => (
            <section
              key={court.courtId}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {court.courtName}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {court.sportDisplayName} · {court.surfaceType}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                {court.slots.map((slot) => {
                  const meta = getSlotVisualMeta(slot);
                  const isInteractive =
                    slot.status === "available" || slot.status === "held";
                  return (
                    <button
                      key={`${court.courtId}-${slot.startTime}`}
                      type="button"
                      data-slot-visual={meta.visualState}
                      disabled={!isInteractive}
                      onClick={() => handleSlotClick(court, slot)}
                      className={cn(
                        "flex min-h-[76px] flex-col items-start justify-between rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:cursor-default",
                        meta.className,
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="text-xs font-bold tabular-nums">
                          {formatTime12h(slot.startTime)}
                        </span>
                        <span className="text-[11px] font-semibold">
                          {meta.badgeText}
                        </span>
                      </div>

                      <div className="mt-2 w-full">
                        {slot.bookingReference ? (
                          <p className="truncate font-mono text-[11px] opacity-90">
                            {slot.customerName ?? slot.customerPhone ?? slot.bookingReference}
                          </p>
                        ) : (
                          <p className="text-xs font-bold tabular-nums">
                            {formatInrFromPaise(slot.pricePaise)}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <WalkInDialog
        open={walkInOpen}
        onOpenChange={setWalkInOpen}
        target={walkInTarget}
        onConfirmed={async () => {
          setConflictToast(null);
          await fetchGrid({ silent: true });
        }}
        onConflict={async (msg) => {
          setConflictToast(msg);
          await fetchGrid({ silent: true });
        }}
      />
    </div>
  );
}
