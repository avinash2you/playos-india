// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveCourtGrid } from "../LiveCourtGrid";

const SAMPLE_COURTS_GRID = [
  {
    courtId: "11111111-1111-4111-8111-111111111111",
    courtName: "Court 1",
    surfaceType: "BWF Synthetic Mat",
    sportSlug: "badminton",
    sportDisplayName: "Badminton",
    slots: [
      {
        startTime: "17:00",
        endTime: "18:00",
        pricePaise: 50_000,
        status: "available",
        bookingId: null,
        bookingReference: null,
        bookingSource: null,
        customerPhone: null,
        customerName: null,
        checkedInAt: null,
        holdUserId: null,
      },
      {
        startTime: "18:00",
        endTime: "19:00",
        pricePaise: 70_000,
        status: "held",
        bookingId: null,
        bookingReference: null,
        bookingSource: "online_hold",
        customerPhone: null,
        customerName: null,
        checkedInAt: null,
        holdUserId: "user-hold-1",
      },
      {
        startTime: "19:00",
        endTime: "20:00",
        pricePaise: 70_000,
        status: "confirmed",
        bookingId: "booking-1",
        bookingReference: "PLY-2026-ONL1",
        bookingSource: "direct_link",
        customerPhone: "+919876543210",
        customerName: "Ananya",
        checkedInAt: null,
        holdUserId: null,
      },
      {
        startTime: "20:00",
        endTime: "21:00",
        pricePaise: 70_000,
        status: "confirmed",
        bookingId: "booking-2",
        bookingReference: "PLY-2026-WLK1",
        bookingSource: "walk_in",
        customerPhone: "+919876500000",
        customerName: "Rohan",
        checkedInAt: null,
        holdUserId: null,
      },
      {
        startTime: "21:00",
        endTime: "22:00",
        pricePaise: 70_000,
        status: "checked_in",
        bookingId: "booking-3",
        bookingReference: "PLY-2026-CHK1",
        bookingSource: "marketplace",
        customerPhone: "+919876511111",
        customerName: "Kiran",
        checkedInAt: "2026-12-30T15:30:00.000Z",
        holdUserId: null,
      },
    ],
  },
];

describe("LiveCourtGrid & WalkInDialog", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders all 5 color-coded visual slot states and auto-polls every 10 seconds", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        date: "2026-12-30",
        courts: SAMPLE_COURTS_GRID,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveCourtGrid
        initialVenues={[
          { id: "venue-1", name: "Smash Arena", slug: "smash-arena" },
        ]}
        initialDate="2026-12-30"
        pollIntervalMs={10_000}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("Court 1")).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot-visual="available"]'),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot-visual="held"]'),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot-visual="confirmed-online"]'),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot-visual="walk-in"]'),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot-visual="checked-in"]'),
    ).toBeInTheDocument();

    const callsAfterMount = fetchMock.mock.calls.length;

    await act(async () => {
      vi.advanceTimersByTime(10_100);
      await Promise.resolve();
    });

    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterMount);
  });

  it("opens WalkInDialog on available slot click and updates grid immediately upon 201 confirmation", async () => {
    const updatedGrid = [
      {
        ...SAMPLE_COURTS_GRID[0]!,
        slots: SAMPLE_COURTS_GRID[0]!.slots.map((slot) =>
          slot.startTime === "17:00"
            ? {
                ...slot,
                status: "confirmed",
                bookingId: "booking-walkin-99",
                bookingReference: "PLY-WALK-99",
                bookingSource: "walk_in",
                customerPhone: "+919876543210",
                customerName: "WalkIn Guest",
              }
            : slot,
        ),
      },
    ];

    const fetchMock = vi
      .fn()
      // 1) Initial grid load
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ date: "2026-12-30", courts: SAMPLE_COURTS_GRID }),
      })
      // 2) POST /api/venue-os/walk-ins
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ booking: { id: "booking-walkin-99" } }),
      })
      // 3) Grid refresh after walk-in
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ date: "2026-12-30", courts: updatedGrid }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveCourtGrid
        initialVenues={[
          { id: "venue-1", name: "Smash Arena", slug: "smash-arena" },
        ]}
        initialDate="2026-12-30"
        pollIntervalMs={0}
      />,
    );

    const availableBtn = await screen.findByRole("button", {
      name: /5:00 PM/i,
    });
    fireEvent.click(availableBtn);

    expect(screen.getByTestId("walkin-price-inr")).toHaveTextContent("₹500");

    fireEvent.change(screen.getByPlaceholderText("9876543210"), {
      target: { value: "9876543210" },
    });
    fireEvent.click(screen.getByRole("button", { name: "UPI" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Walk-In" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/venue-os/walk-ins",
        expect.objectContaining({ method: "POST" }),
      );
    });

    await waitFor(() => {
      expect(screen.getByText("WalkIn Guest")).toBeInTheDocument();
    });
  });

  it("shows clear conflict alert and refreshes grid on 409 walk-in collision", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ date: "2026-12-30", courts: SAMPLE_COURTS_GRID }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({
          error: {
            code: "SLOT_ALREADY_LOCKED",
            message: "This court slot is currently held by an online checkout.",
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ date: "2026-12-30", courts: SAMPLE_COURTS_GRID }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveCourtGrid
        initialVenues={[
          { id: "venue-1", name: "Smash Arena", slug: "smash-arena" },
        ]}
        initialDate="2026-12-30"
        pollIntervalMs={0}
      />,
    );

    const availableBtn = await screen.findByRole("button", {
      name: /5:00 PM/i,
    });
    fireEvent.click(availableBtn);

    fireEvent.change(screen.getByPlaceholderText("9876543210"), {
      target: { value: "9876543210" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Walk-In" }));

    const toast = await screen.findByTestId("grid-conflict-toast");
    expect(toast).toHaveTextContent(
      "currently held by an online checkout",
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
