"use client";

import Image from "next/image";
import Link from "next/link";
import React, { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  resolveAssetByKey,
} from "@playos/ui";
import {
  apiErrorEnvelopeSchema,
  createCourtInputSchema,
  type CourtDTO,
  type VenueDTO,
} from "@playos/validators";

export interface PublicSportOption {
  id: string;
  slug: string;
  displayName: string;
  sportAssetKey: string;
  fallbackAssetKey: string;
}

export function CourtInventoryManager() {
  const [venues, setVenues] = useState<VenueDTO[]>([]);
  const [selectedVenueId, setSelectedVenueId] = useState("");
  const [sports, setSports] = useState<PublicSportOption[]>([]);
  const [courts, setCourts] = useState<CourtDTO[]>([]);

  const [courtName, setCourtName] = useState("");
  const [sportSlug, setSportSlug] = useState("");
  const [surfaceType, setSurfaceType] = useState("");

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadInitial() {
      setLoading(true);
      setErrorMessage(null);
      try {
        const [venuesRes, configRes] = await Promise.all([
          fetch("/api/venue-os/venues"),
          fetch("/api/public/config"),
        ]);

        if (!venuesRes.ok || !configRes.ok) {
          throw new Error("Unable to load venues and active sports catalog.");
        }

        const venuesJson = (await venuesRes.json()) as { venues: VenueDTO[] };
        const configJson = (await configRes.json()) as {
          sports: PublicSportOption[];
        };

        if (!active) return;

        setVenues(venuesJson.venues);
        setSports(configJson.sports);

        if (configJson.sports[0]) {
          setSportSlug(configJson.sports[0].slug);
        }

        const firstVenue = venuesJson.venues[0];
        if (firstVenue) {
          setSelectedVenueId(firstVenue.id);
          const courtsRes = await fetch(
            `/api/venue-os/courts?venueId=${encodeURIComponent(firstVenue.id)}`,
          );
          if (courtsRes.ok && active) {
            const courtsJson = (await courtsRes.json()) as { courts: CourtDTO[] };
            setCourts(courtsJson.courts);
          }
        }
      } catch (err) {
        if (!active) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Failed to load court inventory.",
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadInitial();
    return () => {
      active = false;
    };
  }, []);

  async function handleVenueChange(nextVenueId: string) {
    setSelectedVenueId(nextVenueId);
    setErrorMessage(null);
    if (!nextVenueId) {
      setCourts([]);
      return;
    }

    const res = await fetch(
      `/api/venue-os/courts?venueId=${encodeURIComponent(nextVenueId)}`,
    );
    if (res.ok) {
      const json = (await res.json()) as { courts: CourtDTO[] };
      setCourts(json.courts);
    }
  }

  async function handleCreateCourt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const validated = createCourtInputSchema.safeParse({
      venueId: selectedVenueId,
      name: courtName,
      sportSlug,
      surfaceType,
    });

    if (!validated.success) {
      const firstIssue =
        Object.values(validated.error.flatten().fieldErrors).flat()[0] ??
        "Please complete all court fields.";
      setErrorMessage(firstIssue);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/venue-os/courts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated.data),
      });

      const body = (await res.json()) as {
        court?: CourtDTO;
        error?: unknown;
      };

      if (!res.ok) {
        const parsedErr = apiErrorEnvelopeSchema.safeParse(body);
        setErrorMessage(
          parsedErr.success
            ? parsedErr.data.error.message
            : "Unable to create court.",
        );
        return;
      }

      if (body.court) {
        setCourts((prev) => [...prev, body.court!]);
        setCourtName("");
        setSurfaceType("");
      }
    } catch {
      setErrorMessage("Network error creating court.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!loading && venues.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>No Venues Onboarded Yet</CardTitle>
          <CardDescription>
            Create your first venue before adding courts and configuring pricing.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/dashboard/onboarding"
            className="inline-flex h-10 items-center justify-center rounded-md bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700"
          >
            Start Venue Onboarding
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="border-slate-200 bg-white">
        <CardHeader>
          <CardTitle>Add Court</CardTitle>
          <CardDescription>
            Assign courts to active sports configured in PlayOS catalog.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateCourt} className="grid gap-4 sm:grid-cols-2" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="court-venue-select"
                className="text-sm font-medium text-slate-700"
              >
                Venue
              </label>
              <select
                id="court-venue-select"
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
                htmlFor="court-sport-select"
                className="text-sm font-medium text-slate-700"
              >
                Sport
              </label>
              <select
                id="court-sport-select"
                aria-label="Sport"
                value={sportSlug}
                disabled={loading}
                onChange={(e) => setSportSlug(e.target.value)}
                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {sports.length === 0 ? (
                  <option value="">
                    {loading ? "Loading sports..." : "No active sports"}
                  </option>
                ) : (
                  sports.map((sport) => (
                    <option key={sport.id} value={sport.slug}>
                      {sport.displayName}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="court-name-input"
                className="text-sm font-medium text-slate-700"
              >
                Court Name
              </label>
              <Input
                id="court-name-input"
                placeholder="e.g. Court 1"
                value={courtName}
                onChange={(e) => setCourtName(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="court-surface-input"
                className="text-sm font-medium text-slate-700"
              >
                Surface Type
              </label>
              <Input
                id="court-surface-input"
                placeholder="e.g. BWF Synthetic Mat"
                value={surfaceType}
                onChange={(e) => setSurfaceType(e.target.value)}
                required
              />
            </div>

            {errorMessage ? (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2"
              >
                {errorMessage}
              </div>
            ) : null}

            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" disabled={submitting || loading || !selectedVenueId}>
                {submitting ? "Adding Court..." : "Add Court"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {courts.map((court) => {
          const sportMeta = sports.find((s) => s.slug === court.sportSlug);
          const assetSrc = resolveAssetByKey(
            sportMeta?.fallbackAssetKey ?? court.sportSlug,
          );
          return (
            <Card key={court.id} className="overflow-hidden border-slate-200 bg-white">
              <div className="relative h-36 w-full bg-slate-100">
                <Image
                  src={assetSrc}
                  alt={court.sportDisplayName}
                  fill
                  className="object-cover"
                />
              </div>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">{court.name}</CardTitle>
                  <Badge variant="verified">{court.sportDisplayName}</Badge>
                </div>
                <CardDescription>{court.surfaceType}</CardDescription>
              </CardHeader>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
