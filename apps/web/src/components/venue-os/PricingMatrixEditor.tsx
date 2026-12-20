"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  cn,
  formatInrFromPaise,
} from "@playos/ui";
import {
  apiErrorEnvelopeSchema,
  type CourtDTO,
  type PricingRuleDTO,
  type VenueDTO,
} from "@playos/validators";

const IST_WEEKDAYS = [
  { dayOfWeek: 0, shortLabel: "Sun", label: "Sunday" },
  { dayOfWeek: 1, shortLabel: "Mon", label: "Monday" },
  { dayOfWeek: 2, shortLabel: "Tue", label: "Tuesday" },
  { dayOfWeek: 3, shortLabel: "Wed", label: "Wednesday" },
  { dayOfWeek: 4, shortLabel: "Thu", label: "Thursday" },
  { dayOfWeek: 5, shortLabel: "Fri", label: "Friday" },
  { dayOfWeek: 6, shortLabel: "Sat", label: "Saturday" },
] as const;

type QuickFillPresetKey = "weekday_base" | "weekday_peak" | "weekend_all_day";

interface QuickFillPreset {
  key: QuickFillPresetKey;
  label: string;
  days: readonly number[];
  startTime: string;
  endTime: string;
  suggestedRupees: string;
}

const QUICK_FILL_PRESETS: readonly QuickFillPreset[] = [
  {
    key: "weekday_base",
    label: "Weekday Base",
    days: [1, 2, 3, 4, 5],
    startTime: "06:00",
    endTime: "18:00",
    suggestedRupees: "450",
  },
  {
    key: "weekday_peak",
    label: "Weekday Peak 6–11 PM",
    days: [1, 2, 3, 4, 5],
    startTime: "18:00",
    endTime: "23:00",
    suggestedRupees: "700",
  },
  {
    key: "weekend_all_day",
    label: "Weekend All-Day",
    days: [0, 6],
    startTime: "06:00",
    endTime: "23:00",
    suggestedRupees: "800",
  },
];

/**
 * Converts a user-entered rupee string (e.g. `"450"` or `"450.50"`) into
 * exact integer paise strictly at the client submit boundary.
 */
export function convertRupeesToPaise(rupeesInput: string): number | null {
  const trimmed = rupeesInput.trim();
  if (!trimmed) {
    return null;
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return Math.round(numeric * 100);
}

export function PricingMatrixEditor() {
  const [venues, setVenues] = useState<VenueDTO[]>([]);
  const [selectedVenueId, setSelectedVenueId] = useState("");
  const [courts, setCourts] = useState<CourtDTO[]>([]);
  const [selectedCourtId, setSelectedCourtId] = useState("");
  const [rules, setRules] = useState<PricingRuleDTO[]>([]);

  const [selectedDays, setSelectedDays] = useState<number[]>([1]);
  const [startTime, setStartTime] = useState("06:00");
  const [endTime, setEndTime] = useState("18:00");
  const [rupeesInput, setRupeesInput] = useState("450");

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflictingRuleId, setConflictingRuleId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadData() {
      setLoading(true);
      setErrorMessage(null);
      try {
        const venuesRes = await fetch("/api/venue-os/venues");
        if (!venuesRes.ok) {
          throw new Error("Unable to load venues.");
        }
        const venuesJson = (await venuesRes.json()) as { venues: VenueDTO[] };
        if (!active) return;

        setVenues(venuesJson.venues);
        const firstVenue = venuesJson.venues[0];
        if (firstVenue) {
          setSelectedVenueId(firstVenue.id);
          const [courtsRes, rulesRes] = await Promise.all([
            fetch(
              `/api/venue-os/courts?venueId=${encodeURIComponent(firstVenue.id)}`,
            ),
            fetch(
              `/api/venue-os/pricing-rules?venueId=${encodeURIComponent(firstVenue.id)}`,
            ),
          ]);

          if (courtsRes.ok && active) {
            const courtsJson = (await courtsRes.json()) as { courts: CourtDTO[] };
            setCourts(courtsJson.courts);
            if (courtsJson.courts[0]) {
              setSelectedCourtId(courtsJson.courts[0].id);
            }
          }

          if (rulesRes.ok && active) {
            const rulesJson = (await rulesRes.json()) as {
              pricingRules: PricingRuleDTO[];
            };
            setRules(rulesJson.pricingRules);
          }
        }
      } catch (err) {
        if (!active) return;
        setErrorMessage(
          err instanceof Error ? err.message : "Unable to load pricing matrix.",
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadData();
    return () => {
      active = false;
    };
  }, []);

  const courtRules = useMemo(
    () => rules.filter((rule) => rule.courtId === selectedCourtId),
    [rules, selectedCourtId],
  );

  async function handleVenueChange(nextVenueId: string) {
    setSelectedVenueId(nextVenueId);
    setConflictingRuleId(null);
    setErrorMessage(null);
    if (!nextVenueId) {
      setCourts([]);
      setSelectedCourtId("");
      setRules([]);
      return;
    }

    const [courtsRes, rulesRes] = await Promise.all([
      fetch(`/api/venue-os/courts?venueId=${encodeURIComponent(nextVenueId)}`),
      fetch(
        `/api/venue-os/pricing-rules?venueId=${encodeURIComponent(nextVenueId)}`,
      ),
    ]);

    if (courtsRes.ok) {
      const courtsJson = (await courtsRes.json()) as { courts: CourtDTO[] };
      setCourts(courtsJson.courts);
      setSelectedCourtId(courtsJson.courts[0]?.id ?? "");
    }
    if (rulesRes.ok) {
      const rulesJson = (await rulesRes.json()) as {
        pricingRules: PricingRuleDTO[];
      };
      setRules(rulesJson.pricingRules);
    }
  }

  function applyQuickFill(preset: QuickFillPreset) {
    setSelectedDays([...preset.days]);
    setStartTime(preset.startTime);
    setEndTime(preset.endTime);
    if (!rupeesInput.trim()) {
      setRupeesInput(preset.suggestedRupees);
    }
    setConflictingRuleId(null);
    setErrorMessage(null);
  }

  function toggleDay(dayOfWeek: number) {
    setSelectedDays((prev) =>
      prev.includes(dayOfWeek)
        ? prev.filter((d) => d !== dayOfWeek)
        : [...prev, dayOfWeek].sort((a, b) => a - b),
    );
  }

  async function handleSubmitRule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setConflictingRuleId(null);

    if (!selectedCourtId) {
      setErrorMessage("Please select a court first.");
      return;
    }

    if (selectedDays.length === 0) {
      setErrorMessage("Select at least one day of the week.");
      return;
    }

    const pricePaise = convertRupeesToPaise(rupeesInput);
    if (pricePaise === null) {
      setErrorMessage("Enter a valid positive hourly price in ₹.");
      return;
    }

    if (startTime >= endTime) {
      setErrorMessage("Start time must be earlier than end time.");
      return;
    }

    setSubmitting(true);
    try {
      const createdRules: PricingRuleDTO[] = [];

      for (const dayOfWeek of selectedDays) {
        const res = await fetch("/api/venue-os/pricing-rules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            courtId: selectedCourtId,
            dayOfWeek,
            startTime,
            endTime,
            pricePaise,
          }),
        });

        const payload = (await res.json()) as {
          pricingRule?: PricingRuleDTO;
          error?: {
            code?: string;
            message?: string;
            details?: { conflictingRule?: { id?: string } };
          };
        };

        if (!res.ok) {
          if (payload.error?.code === "OVERLAPPING_PRICING_RULE") {
            const conflictId = payload.error.details?.conflictingRule?.id ?? null;
            setConflictingRuleId(conflictId);
            setErrorMessage(
              payload.error.message ??
                "Time window overlaps an existing pricing rule.",
            );
          } else {
            const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
            setErrorMessage(
              parsedErr.success
                ? parsedErr.data.error.message
                : "Failed to save pricing rule.",
            );
          }
          if (createdRules.length > 0) {
            setRules((prev) => [...prev, ...createdRules]);
          }
          return;
        }

        if (payload.pricingRule) {
          createdRules.push(payload.pricingRule);
        }
      }

      if (createdRules.length > 0) {
        setRules((prev) => [...prev, ...createdRules]);
      }
    } catch {
      setErrorMessage("Network error saving pricing rules.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="border-slate-200 bg-white">
        <CardHeader>
          <CardTitle>Configure Hourly Pricing</CardTitle>
          <CardDescription>
            Enter hourly rates in ₹. All rates are converted strictly to integer
            paise on submit and validated against overlapping windows.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="pricing-venue-select"
                className="text-sm font-medium text-slate-700"
              >
                Venue
              </label>
              <select
                id="pricing-venue-select"
                aria-label="Venue"
                value={selectedVenueId}
                disabled={loading}
                onChange={(e) => void handleVenueChange(e.target.value)}
                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pricing-court-select"
                className="text-sm font-medium text-slate-700"
              >
                Court
              </label>
              <select
                id="pricing-court-select"
                aria-label="Court"
                value={selectedCourtId}
                disabled={loading || courts.length === 0}
                onChange={(e) => {
                  setSelectedCourtId(e.target.value);
                  setConflictingRuleId(null);
                  setErrorMessage(null);
                }}
                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {courts.length === 0 ? (
                  <option value="">No courts available</option>
                ) : (
                  courts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.sportDisplayName})
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Quick-Fill Presets
            </p>
            <div className="flex flex-wrap gap-2">
              {QUICK_FILL_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => applyQuickFill(preset)}
                  className="inline-flex min-h-[36px] items-center rounded-full border border-slate-300 bg-slate-50 px-3.5 py-1 text-xs font-semibold text-slate-800 hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-800"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleSubmitRule} className="space-y-4" noValidate>
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Days (IST)</p>
              <div className="flex flex-wrap gap-2">
                {IST_WEEKDAYS.map((day) => {
                  const selected = selectedDays.includes(day.dayOfWeek);
                  return (
                    <button
                      key={day.dayOfWeek}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleDay(day.dayOfWeek)}
                      className={cn(
                        "rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors",
                        selected
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
                      )}
                    >
                      {day.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="pricing-start-time"
                  className="text-sm font-medium text-slate-700"
                >
                  Start Time (IST)
                </label>
                <Input
                  id="pricing-start-time"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pricing-end-time"
                  className="text-sm font-medium text-slate-700"
                >
                  End Time (IST)
                </label>
                <Input
                  id="pricing-end-time"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pricing-rupees"
                  className="text-sm font-medium text-slate-700"
                >
                  Hourly Rate (₹)
                </label>
                <Input
                  id="pricing-rupees"
                  type="number"
                  min={1}
                  step="1"
                  value={rupeesInput}
                  onChange={(e) => setRupeesInput(e.target.value)}
                  required
                />
              </div>
            </div>

            {errorMessage ? (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              >
                {errorMessage}
              </div>
            ) : null}

            <div className="flex justify-end">
              <Button type="submit" disabled={submitting || loading || !selectedCourtId}>
                {submitting ? "Saving Rules..." : "Save Pricing Rule"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200 bg-white">
        <CardHeader>
          <CardTitle className="text-lg">Weekly Pricing Matrix</CardTitle>
          <CardDescription>
            Active DB pricing windows across all 7 IST days for the selected
            court.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {IST_WEEKDAYS.map((day) => {
              const dayRules = courtRules.filter(
                (r) => r.dayOfWeek === day.dayOfWeek,
              );
              return (
                <div
                  key={day.dayOfWeek}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                >
                  <p className="text-sm font-semibold text-slate-900">
                    {day.label}
                  </p>
                  <div className="mt-2 space-y-2">
                    {dayRules.length === 0 ? (
                      <p className="text-xs text-slate-400">No rules set</p>
                    ) : (
                      dayRules.map((rule) => {
                        const isConflicting = conflictingRuleId === rule.id;
                        return (
                          <div
                            key={rule.id}
                            data-testid={`pricing-rule-row-${rule.id}`}
                            data-conflicting={isConflicting ? "true" : "false"}
                            className={cn(
                              "flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs",
                              isConflicting
                                ? "border-red-500 bg-red-50 text-red-900 ring-2 ring-red-200"
                                : "border-slate-200 bg-white text-slate-800",
                            )}
                          >
                            <span className="font-mono">
                              {rule.startTime}–{rule.endTime}
                            </span>
                            <Badge
                              variant={isConflicting ? "destructive" : "available"}
                              className="tabular-nums"
                            >
                              {formatInrFromPaise(rule.pricePaise)}
                            </Badge>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
