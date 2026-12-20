// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  QrCheckInScanner,
  type CheckInCourtOption,
} from "../QrCheckInScanner";

const SAMPLE_COURTS: CheckInCourtOption[] = [
  {
    id: "court-1111",
    name: "Court 1",
    venueId: "venue-1",
    venueName: "Smash Arena",
    sportDisplayName: "Badminton",
  },
  {
    id: "court-2222",
    name: "Court 2",
    venueId: "venue-1",
    venueName: "Smash Arena",
    sportDisplayName: "Pickleball",
  },
];

describe("QrCheckInScanner", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("allows selecting a court, entering a 6-digit PIN via keypad, and rendering Verified — Allow Entry", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        booking: {
          id: "booking-1",
          bookingReference: "PLY-202612-AA11BB",
          courtId: "court-2222",
          slotDate: "2026-12-30",
          startTime: "18:00",
          endTime: "19:00",
          status: "checked_in",
          checkedInAt: "2026-12-30T12:30:00.000Z",
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<QrCheckInScanner initialCourts={SAMPLE_COURTS} />);

    // Select Court 2
    fireEvent.change(
      screen.getByRole("combobox", { name: /Select Court for Check-In/i }),
      { target: { value: "court-2222" } },
    );

    // Switch to Enter 6-Digit PIN tab
    fireEvent.click(screen.getByRole("tab", { name: /Enter 6-Digit PIN/i }));

    for (const digit of ["8", "4", "9", "2", "0", "1"]) {
      fireEvent.click(screen.getByRole("button", { name: digit }));
    }

    const submitBtn = screen.getByRole("button", {
      name: /Verify & Check In/i,
    });
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/venue-os/check-in",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ courtId: "court-2222", pin: "849201" }),
        }),
      );
    });

    const successCard = await screen.findByTestId("checkin-success-card");
    expect(successCard).toHaveTextContent("Verified — Allow Entry");
    expect(successCard).toHaveTextContent("PLY-202612-AA11BB");
  });

  it("submits scanned QR payload and renders red error banner with exact server error reason on failure", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        error: {
          code: "ALREADY_CHECKED_IN",
          message: "This booking has already been checked in.",
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<QrCheckInScanner initialCourts={SAMPLE_COURTS} />);

    expect(screen.getByTestId("qr-camera-viewfinder")).toBeInTheDocument();

    fireEvent.change(
      screen.getByRole("textbox", { name: /Scanned QR code payload/i }),
      { target: { value: "qr-token-already-used" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /Verify QR/i }));

    const errorBanner = await screen.findByTestId("checkin-error-banner");
    expect(errorBanner).toHaveTextContent(
      "This booking has already been checked in.",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/venue-os/check-in",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          courtId: "court-1111",
          qrSecret: "qr-token-already-used",
        }),
      }),
    );
  });
});
