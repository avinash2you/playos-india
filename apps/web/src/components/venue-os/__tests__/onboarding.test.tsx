// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardNav } from "../DashboardNav";
import { OnboardingForm } from "../OnboardingForm";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/onboarding",
}));

const MOCK_CONFIG = {
  cities: [
    {
      id: "city-hyd-1",
      name: "Hyderabad",
      slug: "hyderabad",
      state: "Telangana",
    },
    {
      id: "city-blr-2",
      name: "Bengaluru",
      slug: "bengaluru",
      state: "Karnataka",
    },
  ],
  localities: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      cityId: "city-hyd-1",
      name: "Gachibowli",
      slug: "gachibowli",
      serviceRadiusMeters: 5000,
      centerLat: 17.4401,
      centerLng: 78.3489,
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      cityId: "city-blr-2",
      name: "Indiranagar",
      slug: "indiranagar",
      serviceRadiusMeters: 5000,
      centerLat: 12.9784,
      centerLng: 77.6408,
    },
  ],
  sports: [],
};

describe("DashboardNav role filtering", () => {
  afterEach(() => {
    cleanup();
  });

  it("hides owner-only tabs from venue_staff and shows all tabs to venue_owner", () => {
    const { rerender } = render(<DashboardNav role="venue_staff" />);
    expect(screen.getAllByText("Live Grid").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Check-In").length).toBeGreaterThan(0);
    expect(screen.queryByText("Courts")).not.toBeInTheDocument();
    expect(screen.queryByText("Pricing")).not.toBeInTheDocument();
    expect(screen.queryByText("Settlements")).not.toBeInTheDocument();

    rerender(<DashboardNav role="venue_owner" />);
    expect(screen.getAllByText("Courts").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Pricing").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Settlements").length).toBeGreaterThan(0);
  });
});

describe("OnboardingForm DB-driven dropdowns and venue submission", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("populates cities & localities from /api/public/config, previews slug live, validates, and shows copyable celebration card", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => MOCK_CONFIG,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          venue: {
            id: "33333333-3333-4333-8333-333333333333",
            ownerId: "44444444-4444-4444-8444-444444444444",
            localityId: "11111111-1111-4111-8111-111111111111",
            name: "Gachibowli Smash Arena",
            slug: "gachibowli-smash-arena",
            address: "Plot 14, Financial District Road, Gachibowli",
            lat: 17.4401,
            lng: 78.3489,
            upiId: "smash@okaxis",
            cancellationCutoffMinutes: null,
            isActive: true,
          },
        }),
      });

    vi.stubGlobal("fetch", fetchMock);

    render(<OnboardingForm />);

    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Hyderabad" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "Bengaluru" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "Gachibowli" })).toBeInTheDocument();
    });

    // Switch city to Bengaluru -> updates locality options dynamically
    fireEvent.change(screen.getByLabelText("City"), {
      target: { value: "city-blr-2" },
    });
    expect(screen.getByRole("option", { name: "Indiranagar" })).toBeInTheDocument();

    // Switch back to Hyderabad / Gachibowli
    fireEvent.change(screen.getByLabelText("City"), {
      target: { value: "city-hyd-1" },
    });

    fireEvent.change(screen.getByLabelText("Venue Name"), {
      target: { value: "Gachibowli Smash Arena" },
    });
    expect(screen.getByTestId("live-slug-preview")).toHaveTextContent(
      "/v/gachibowli-smash-arena",
    );

    // Reserved slug check blocks submit client-side with clear alert
    fireEvent.change(screen.getByLabelText("Custom URL Slug (Optional)"), {
      target: { value: "admin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/reserved/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Clear custom slug, enter valid address & UPI, and submit
    fireEvent.change(screen.getByLabelText("Custom URL Slug (Optional)"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Full Venue Address"), {
      target: { value: "Plot 14, Financial District Road, Gachibowli" },
    });
    fireEvent.change(screen.getByLabelText("Settlement UPI ID"), {
      target: { value: "smash@okaxis" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));

    await waitFor(() => {
      expect(
        screen.getByTestId("venue-created-celebration"),
      ).toBeInTheDocument();
    });

    expect(screen.getByText("/v/gachibowli-smash-arena")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Copy WhatsApp Link" }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining("/v/gachibowli-smash-arena"),
      );
      expect(screen.getByText("Copied Link!")).toBeInTheDocument();
    });
  });
});
