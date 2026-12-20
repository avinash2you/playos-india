// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SlotBookingClient } from "../SlotBookingClient";
import { SlotGrid } from "../SlotGrid";

const SAMPLE_COURTS = [
  {
    id: "court-1",
    venueId: "venue-1",
    name: "Court 1",
    surfaceType: "BWF Synthetic Mat",
    sportId: "sport-1",
    sportSlug: "badminton",
    sportDisplayName: "Badminton",
    sportAssetKey: "badminton",
    fallbackAssetKey: "badminton",
    slots: [
      {
        startTime: "18:00",
        endTime: "19:00",
        pricePaise: 45_000,
        status: "available" as const,
      },
      {
        startTime: "19:00",
        endTime: "20:00",
        pricePaise: 70_000,
        status: "held" as const,
      },
      {
        startTime: "20:00",
        endTime: "21:00",
        pricePaise: 70_000,
        status: "booked" as const,
      },
    ],
  },
];

describe("SlotGrid availability & states", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders rupee formatting from pricePaise and keeps held/booked slots non-clickable", () => {
    const onSelectSlot = vi.fn();
    render(<SlotGrid courts={SAMPLE_COURTS} onSelectSlot={onSelectSlot} />);

    const availableBtn = screen.getByRole("button", { name: /6:00 PM/i });
    const heldBtn = screen.getByRole("button", { name: /7:00 PM/i });
    const bookedBtn = screen.getByRole("button", { name: /8:00 PM/i });

    expect(availableBtn).toBeEnabled();
    expect(availableBtn).toHaveTextContent("₹450");
    expect(heldBtn).toBeDisabled();
    expect(heldBtn).toHaveTextContent("Held");
    expect(bookedBtn).toBeDisabled();
    expect(bookedBtn).toHaveTextContent("Booked");

    fireEvent.click(heldBtn);
    fireEvent.click(bookedBtn);
    expect(onSelectSlot).not.toHaveBeenCalled();

    fireEvent.click(availableBtn);
    expect(onSelectSlot).toHaveBeenCalledTimes(1);
    expect(onSelectSlot).toHaveBeenCalledWith({
      court: SAMPLE_COURTS[0],
      slot: SAMPLE_COURTS[0]?.slots[0],
    });
  });

  it("renders local noBookings empty-state illustration when zero slots exist", () => {
    render(<SlotGrid courts={[]} onSelectSlot={vi.fn()} />);

    expect(screen.getByTestId("slots-empty-state")).toBeInTheDocument();
    const img = screen.getByAltText("No slots available");
    expect(img.getAttribute("src")).toContain("no-bookings.webp");
  });
});

describe("SlotBookingClient live re-fetch", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("re-fetches live availability from /api/public/venues/[slug]/slots when switching date or sport", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ courts: SAMPLE_COURTS }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          courts: [
            {
              ...SAMPLE_COURTS[0],
              slots: [
                {
                  startTime: "07:00",
                  endTime: "08:00",
                  pricePaise: 60_000,
                  status: "available",
                },
              ],
            },
          ],
        }),
      });

    vi.stubGlobal("fetch", fetchMock);

    render(
      <SlotBookingClient
        venueSlug="smash-arena-gachibowli"
        initialCourts={SAMPLE_COURTS}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /6:00 PM/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Tomorrow/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /7:00 AM/i })).toHaveTextContent(
        "₹600",
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
