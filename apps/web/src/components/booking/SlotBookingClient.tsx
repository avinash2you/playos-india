"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiErrorEnvelopeSchema } from "@playos/validators";
import type {
  PublicCourtSummary,
  PublicCourtWithSlots,
} from "@/lib/availability/slot-matrix";
import { DateStrip, buildIstDateStrip } from "./DateStrip";
import { SlotGrid, type SelectedCourtSlot } from "./SlotGrid";
import { SportSelector, type VenueSportFilterOption } from "./SportSelector";

export interface SlotBookingClientProps {
  venueSlug: string;
  initialCourts: readonly PublicCourtSummary[];
  initialDate?: string;
  initialSlotsMatrix?: readonly PublicCourtWithSlots[];
  onSlotSelected?: (selection: SelectedCourtSlot) => void;
}

export function SlotBookingClient({
  venueSlug,
  initialCourts,
  initialDate,
  initialSlotsMatrix,
  onSlotSelected,
}: SlotBookingClientProps) {
  const dateStripOptions = useMemo(() => buildIstDateStrip(), []);
  const [selectedDate, setSelectedDate] = useState(
    initialDate ?? dateStripOptions[0]?.isoDate ?? "",
  );
  const [selectedSportSlug, setSelectedSportSlug] = useState<string | null>(null);
  const [courtsWithSlots, setCourtsWithSlots] = useState<PublicCourtWithSlots[]>(
    () => (initialSlotsMatrix ? [...initialSlotsMatrix] : []),
  );
  const [loading, setLoading] = useState(!initialSlotsMatrix);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<{
    courtId: string;
    startTime: string;
  } | null>(null);

  const venueSports = useMemo<VenueSportFilterOption[]>(() => {
    const map = new Map<string, VenueSportFilterOption>();
    for (const court of initialCourts) {
      if (!map.has(court.sportSlug)) {
        map.set(court.sportSlug, {
          slug: court.sportSlug,
          displayName: court.sportDisplayName,
          sportAssetKey: court.sportAssetKey,
        });
      }
    }
    return Array.from(map.values());
  }, [initialCourts]);

  const fetchSlots = useCallback(
    async (date: string, sportSlug: string | null) => {
      if (!date || typeof fetch !== "function") {
        return;
      }
      setLoading(true);
      setErrorMessage(null);

      try {
        const params = new URLSearchParams({ date });
        if (sportSlug) {
          params.set("sport", sportSlug);
        }
        const res = await fetch(
          `/api/public/venues/${encodeURIComponent(venueSlug)}/slots?${params.toString()}`,
        );
        const body = (await res.json()) as {
          courts?: PublicCourtWithSlots[];
          error?: unknown;
        };

        if (!res.ok) {
          const parsedErr = apiErrorEnvelopeSchema.safeParse(body);
          setErrorMessage(
            parsedErr.success
              ? parsedErr.data.error.message
              : "Unable to load live court availability.",
          );
          setCourtsWithSlots([]);
          return;
        }

        setCourtsWithSlots(body.courts ?? []);
      } catch {
        setErrorMessage("Network error fetching live court availability.");
        setCourtsWithSlots([]);
      } finally {
        setLoading(false);
      }
    },
    [venueSlug],
  );

  useEffect(() => {
    if (initialSlotsMatrix) {
      return;
    }
    void fetchSlots(selectedDate, selectedSportSlug);
  }, [fetchSlots, selectedDate, selectedSportSlug, initialSlotsMatrix]);

  function handleDateChange(nextDate: string) {
    setSelectedDate(nextDate);
    setSelectedSlot(null);
    if (initialSlotsMatrix) {
      void fetchSlots(nextDate, selectedSportSlug);
    }
  }

  function handleSportChange(nextSportSlug: string | null) {
    setSelectedSportSlug(nextSportSlug);
    setSelectedSlot(null);
    if (initialSlotsMatrix) {
      void fetchSlots(selectedDate, nextSportSlug);
    }
  }

  function handleSelectSlot(selection: SelectedCourtSlot) {
    setSelectedSlot({
      courtId: selection.court.id,
      startTime: selection.slot.startTime,
    });
    onSlotSelected?.(selection);
  }

  return (
    <div className="space-y-4">
      <SportSelector
        sports={venueSports}
        selectedSportSlug={selectedSportSlug}
        onSelectSport={handleSportChange}
      />

      <DateStrip
        dates={dateStripOptions}
        selectedDate={selectedDate}
        onSelectDate={handleDateChange}
      />

      <SlotGrid
        courts={courtsWithSlots}
        loading={loading}
        errorMessage={errorMessage}
        selectedSlot={selectedSlot}
        onSelectSlot={handleSelectSlot}
      />
    </div>
  );
}
