// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CourtInventoryManager } from "../CourtInventoryManager";
import { PricingMatrixEditor } from "../PricingMatrixEditor";

const SAMPLE_VENUE = {
  id: "11111111-1111-4111-8111-111111111111",
  ownerId: "22222222-2222-4222-8222-222222222222",
  localityId: "33333333-3333-4333-8333-333333333333",
  name: "Gachibowli Smash Arena",
  slug: "gachibowli-smash-arena",
  address: "Plot 14, Financial District",
  lat: 17.4401,
  lng: 78.3489,
  upiId: "smash@okaxis",
  cancellationCutoffMinutes: null,
  isActive: true,
};

const SAMPLE_SPORTS = [
  {
    id: "sport-1",
    slug: "badminton",
    displayName: "Badminton",
    sportAssetKey: "badminton",
    fallbackAssetKey: "badminton",
  },
  {
    id: "sport-2",
    slug: "padel",
    displayName: "Padel",
    sportAssetKey: "pickleball",
    fallbackAssetKey: "pickleball",
  },
];

const SAMPLE_COURT = {
  id: "44444444-4444-4444-8444-444444444444",
  venueId: SAMPLE_VENUE.id,
  sportId: "sport-1",
  sportSlug: "badminton",
  sportDisplayName: "Badminton",
  name: "Court 1",
  surfaceType: "BWF Synthetic Mat",
  isActive: true,
};

describe("CourtInventoryManager", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("populates sports dropdown dynamically from /api/public/config and renders local fallback asset", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ venues: [SAMPLE_VENUE] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ cities: [], localities: [], sports: SAMPLE_SPORTS }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ courts: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ court: SAMPLE_COURT }),
      });

    vi.stubGlobal("fetch", fetchMock);

    render(<CourtInventoryManager />);

    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Badminton" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "Padel" })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Court Name"), {
      target: { value: "Court 1" },
    });
    fireEvent.change(screen.getByLabelText("Surface Type"), {
      target: { value: "BWF Synthetic Mat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Court" }));

    await waitFor(() => {
      expect(screen.getByText("Court 1")).toBeInTheDocument();
    });

    const img = screen.getByAltText("Badminton");
    expect(img.getAttribute("src")).toContain("venue-badminton-default.webp");
  });
});

describe("PricingMatrixEditor", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("converts ₹ input to integer pricePaise on submit and highlights conflicting rule on overlap", async () => {
    const existingRule = {
      id: "55555555-5555-4555-8555-555555555555",
      courtId: SAMPLE_COURT.id,
      dayOfWeek: 1,
      startTime: "06:00",
      endTime: "18:00",
      pricePaise: 45_000,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ venues: [SAMPLE_VENUE] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ courts: [SAMPLE_COURT] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ pricingRules: [existingRule] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          pricingRule: {
            id: "66666666-6666-4666-8666-666666666666",
            courtId: SAMPLE_COURT.id,
            dayOfWeek: 1,
            startTime: "18:00",
            endTime: "23:00",
            pricePaise: 70_000,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({
          error: {
            code: "OVERLAPPING_PRICING_RULE",
            message:
              "Pricing rule overlaps an existing time window for this court and day.",
            details: {
              conflictingRule: existingRule,
            },
          },
        }),
      });

    vi.stubGlobal("fetch", fetchMock);

    render(<PricingMatrixEditor />);

    await waitFor(() => {
      expect(
        screen.getByTestId(`pricing-rule-row-${existingRule.id}`),
      ).toBeInTheDocument();
    });

    // Submit non-overlapping evening rule with ₹700 -> must send pricePaise: 70000
    fireEvent.change(screen.getByLabelText("Start Time (IST)"), {
      target: { value: "18:00" },
    });
    fireEvent.change(screen.getByLabelText("End Time (IST)"), {
      target: { value: "23:00" },
    });
    fireEvent.change(screen.getByLabelText("Hourly Rate (₹)"), {
      target: { value: "700" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Pricing Rule" }));

    await waitFor(() => {
      expect(
        screen.getByTestId("pricing-rule-row-66666666-6666-4666-8666-666666666666"),
      ).toBeInTheDocument();
    });

    const postCall = fetchMock.mock.calls[3];
    const submittedBody = JSON.parse(String(postCall?.[1]?.body)) as {
      pricePaise: number;
    };
    expect(submittedBody.pricePaise).toBe(70_000);

    // Now submit conflicting 17:00-20:00 -> highlights existing conflicting rule row
    fireEvent.change(screen.getByLabelText("Start Time (IST)"), {
      target: { value: "17:00" },
    });
    fireEvent.change(screen.getByLabelText("End Time (IST)"), {
      target: { value: "20:00" },
    });
    fireEvent.change(screen.getByLabelText("Hourly Rate (₹)"), {
      target: { value: "450" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Pricing Rule" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/overlaps/i);
    });

    expect(
      screen
        .getByTestId(`pricing-rule-row-${existingRule.id}`)
        .getAttribute("data-conflicting"),
    ).toBe("true");
  });
});
