"use client";

import Link from "next/link";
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
} from "@playos/ui";
import {
  apiErrorEnvelopeSchema,
  createVenueInputSchema,
  isReservedVenueSlug,
  type VenueDTO,
} from "@playos/validators";
import { slugifyVenueName } from "@/lib/venues/slug";

export interface PublicCityOption {
  id: string;
  name: string;
  slug: string;
  state: string;
}

export interface PublicLocalityOption {
  id: string;
  cityId: string;
  name: string;
  slug: string;
  serviceRadiusMeters: number;
  centerLat: number | null;
  centerLng: number | null;
}

interface PublicConfigPayload {
  cities: PublicCityOption[];
  localities: PublicLocalityOption[];
}

export function OnboardingForm() {
  const [cities, setCities] = useState<PublicCityOption[]>([]);
  const [localities, setLocalities] = useState<PublicLocalityOption[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [customSlug, setCustomSlug] = useState("");
  const [cityId, setCityId] = useState("");
  const [localityId, setLocalityId] = useState("");
  const [address, setAddress] = useState("");
  const [latText, setLatText] = useState("");
  const [lngText, setLngText] = useState("");
  const [upiId, setUpiId] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdVenue, setCreatedVenue] = useState<VenueDTO | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    let active = true;

    async function loadConfig() {
      setLoadingConfig(true);
      setConfigError(null);
      try {
        const res = await fetch("/api/public/config");
        if (!res.ok) {
          throw new Error("Unable to load cities and localities.");
        }
        const data = (await res.json()) as PublicConfigPayload;
        if (!active) return;

        setCities(data.cities);
        setLocalities(data.localities);

        const firstCity = data.cities[0];
        if (firstCity) {
          setCityId(firstCity.id);
          const firstLocality = data.localities.find(
            (loc) => loc.cityId === firstCity.id,
          );
          if (firstLocality) {
            setLocalityId(firstLocality.id);
            if (firstLocality.centerLat !== null && firstLocality.centerLng !== null) {
              setLatText(String(firstLocality.centerLat));
              setLngText(String(firstLocality.centerLng));
            }
          }
        }
      } catch (err) {
        if (!active) return;
        setConfigError(
          err instanceof Error
            ? err.message
            : "Failed to load serviceable cities.",
        );
      } finally {
        if (active) {
          setLoadingConfig(false);
        }
      }
    }

    void loadConfig();
    return () => {
      active = false;
    };
  }, []);

  const filteredLocalities = useMemo(
    () => localities.filter((loc) => loc.cityId === cityId),
    [localities, cityId],
  );

  const previewSlug = useMemo(() => {
    if (customSlug.trim().length > 0) {
      return customSlug.trim().toLowerCase();
    }
    return name.trim().length >= 2 ? slugifyVenueName(name) : "your-venue-slug";
  }, [customSlug, name]);

  function handleCityChange(nextCityId: string) {
    setCityId(nextCityId);
    const firstLoc = localities.find((loc) => loc.cityId === nextCityId);
    if (firstLoc) {
      setLocalityId(firstLoc.id);
      if (firstLoc.centerLat !== null && firstLoc.centerLng !== null) {
        setLatText(String(firstLoc.centerLat));
        setLngText(String(firstLoc.centerLng));
      }
    } else {
      setLocalityId("");
    }
  }

  function handleLocalityChange(nextLocalityId: string) {
    setLocalityId(nextLocalityId);
    const matched = localities.find((loc) => loc.id === nextLocalityId);
    if (matched && matched.centerLat !== null && matched.centerLng !== null) {
      setLatText(String(matched.centerLat));
      setLngText(String(matched.centerLng));
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);

    const parsedLat = Number(latText);
    const parsedLng = Number(lngText);

    if (customSlug.trim() && isReservedVenueSlug(customSlug)) {
      setSubmitError("That URL slug is reserved by PlayOS. Choose a different slug.");
      return;
    }

    const candidatePayload = {
      name,
      slug: customSlug.trim() ? customSlug.trim().toLowerCase() : undefined,
      localityId,
      address,
      lat: parsedLat,
      lng: parsedLng,
      upiId: upiId.trim() ? upiId.trim() : undefined,
    };

    const validated = createVenueInputSchema.safeParse(candidatePayload);
    if (!validated.success) {
      const firstIssue =
        Object.values(validated.error.flatten().fieldErrors).flat()[0] ??
        "Please check all venue onboarding fields.";
      setSubmitError(firstIssue);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/venue-os/venues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated.data),
      });

      const body = (await res.json()) as {
        venue?: VenueDTO;
        error?: unknown;
      };

      if (!res.ok) {
        const parsedErr = apiErrorEnvelopeSchema.safeParse(body);
        setSubmitError(
          parsedErr.success
            ? parsedErr.data.error.message
            : "Unable to create venue. Please review your details.",
        );
        return;
      }

      if (body.venue) {
        setCreatedVenue(body.venue);
      }
    } catch {
      setSubmitError("Network error creating venue. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCopyShareLink() {
    if (!createdVenue) return;
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://playos.in";
    const shareUrl = `${origin}/v/${createdVenue.slug}`;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
    }
  }

  if (createdVenue) {
    const sharePath = `/v/${createdVenue.slug}`;
    return (
      <Card
        data-testid="venue-created-celebration"
        className="border-emerald-500/40 bg-emerald-50/70"
      >
        <CardHeader>
          <div className="flex items-center gap-2">
            <Badge variant="verified">Venue Live</Badge>
          </div>
          <CardTitle className="text-2xl text-emerald-950">
            {createdVenue.name} is ready for 0%-commission bookings!
          </CardTitle>
          <CardDescription className="text-emerald-900/80">
            Share this branded link on your WhatsApp groups so your regular players
            always book at 0% platform fee.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Your Branded Booking URL
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-slate-900">
                {sharePath}
              </p>
            </div>
            <Button type="button" onClick={handleCopyShareLink}>
              {copiedLink ? "Copied Link!" : "Copy WhatsApp Link"}
            </Button>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link
              href="/dashboard/courts"
              className="inline-flex h-10 items-center justify-center rounded-md bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800"
            >
              Add Courts Next
            </Link>
            <Link
              href={sharePath}
              className="inline-flex h-10 items-center justify-center rounded-md border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Preview Booking Page
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-slate-200 bg-white shadow-sm">
      <CardHeader>
        <CardTitle>Onboard Your Sports Venue</CardTitle>
        <CardDescription>
          Create your branded booking link and provision instant UPI settlement
          tracking.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {configError ? (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {configError}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="venue-name"
                className="text-sm font-medium text-slate-700"
              >
                Venue Name
              </label>
              <Input
                id="venue-name"
                placeholder="e.g. Gachibowli Smash Arena"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="venue-city"
                className="text-sm font-medium text-slate-700"
              >
                City
              </label>
              <select
                id="venue-city"
                aria-label="City"
                value={cityId}
                disabled={loadingConfig}
                onChange={(e) => handleCityChange(e.target.value)}
                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {cities.length === 0 ? (
                  <option value="">
                    {loadingConfig ? "Loading cities..." : "No active cities"}
                  </option>
                ) : (
                  cities.map((city) => (
                    <option key={city.id} value={city.id}>
                      {city.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="venue-locality"
                className="text-sm font-medium text-slate-700"
              >
                Serviceable Locality
              </label>
              <select
                id="venue-locality"
                aria-label="Serviceable Locality"
                value={localityId}
                disabled={loadingConfig || filteredLocalities.length === 0}
                onChange={(e) => handleLocalityChange(e.target.value)}
                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {filteredLocalities.length === 0 ? (
                  <option value="">
                    {loadingConfig ? "Loading localities..." : "Select a locality"}
                  </option>
                ) : (
                  filteredLocalities.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="venue-slug"
                className="text-sm font-medium text-slate-700"
              >
                Custom URL Slug (Optional)
              </label>
              <Input
                id="venue-slug"
                placeholder="auto-generated-from-venue-name"
                value={customSlug}
                onChange={(e) => setCustomSlug(e.target.value)}
              />
              <p
                data-testid="live-slug-preview"
                className="text-xs text-slate-500"
              >
                Live link preview:{" "}
                <span className="font-mono font-semibold text-emerald-700">
                  /v/{previewSlug}
                </span>
              </p>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="venue-address"
                className="text-sm font-medium text-slate-700"
              >
                Full Venue Address
              </label>
              <Input
                id="venue-address"
                placeholder="Plot 14, Financial District Road, Gachibowli, Hyderabad"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="venue-lat"
                className="text-sm font-medium text-slate-700"
              >
                Latitude
              </label>
              <Input
                id="venue-lat"
                type="number"
                step="any"
                value={latText}
                onChange={(e) => setLatText(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="venue-lng"
                className="text-sm font-medium text-slate-700"
              >
                Longitude
              </label>
              <Input
                id="venue-lng"
                type="number"
                step="any"
                value={lngText}
                onChange={(e) => setLngText(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="venue-upi"
                className="text-sm font-medium text-slate-700"
              >
                Settlement UPI ID
              </label>
              <Input
                id="venue-upi"
                placeholder="arena@okaxis"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
              />
            </div>
          </div>

          {submitError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              {submitError}
            </div>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" disabled={isSubmitting || loadingConfig}>
              {isSubmitting ? "Creating Venue..." : "Create Venue"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
