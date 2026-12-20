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
import { BookingPassCard, type BookingPassData } from "../BookingPassCard";
import { CancelBookingDialog } from "../CancelBookingDialog";

const SAMPLE_PASS: BookingPassData = {
  bookingId: "booking-1111",
  bookingReference: "PLY-202612-CAN001",
  status: "confirmed",
  venueName: "Smash Arena",
  venueSlug: "smash-arena",
  venueAddress: "Plot 14, Gachibowli",
  localityName: "Gachibowli",
  cityName: "Hyderabad",
  courtName: "Court 1",
  sportDisplayName: "Badminton",
  slotDate: "2099-12-30",
  startTime: "18:00",
  endTime: "19:00",
  basePricePaise: 100_000,
  platformFeePaise: 8_000,
  totalPricePaise: 108_000,
  checkInPin: "112233",
  qrMatrix: [[true]],
  checkedInAt: null,
  cancellationCutoffMinutes: 120,
};

describe("CancelBookingDialog & BookingPassCard refund flow", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("displays exact 100% full refund guarantee from integer paise and updates pass UI to Cancelled & Refunded with refundId", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: "cancelled",
        amountRefundedPaise: 108_000,
        refundId: "rfnd_mock_987654",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<BookingPassCard pass={SAMPLE_PASS} />);

    fireEvent.click(screen.getByRole("button", { name: /Cancel Booking/i }));

    expect(screen.getByTestId("refund-guarantee-banner")).toHaveTextContent(
      "100% Full Refund (₹1,080.00 — ₹0 Fee Retained)",
    );
    expect(screen.getByText(/120 minutes/i)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Confirm 100% Refund/i }),
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/bookings/booking-1111/cancel",
        expect.objectContaining({ method: "POST" }),
      );
    });

    const receipt = await screen.findByTestId("pass-refund-receipt");
    expect(receipt).toHaveTextContent("Cancelled & Refunded");
    expect(receipt).toHaveTextContent("rfnd_mock_987654");
    expect(screen.getByText("Cancelled & Refunded")).toBeInTheDocument();
  });

  it("displays server error message when cancellation window is closed (400)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        error: {
          code: "CANCELLATION_WINDOW_CLOSED",
          message: "Self-service cancellation closes 120 minutes before slot start.",
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <CancelBookingDialog
        bookingId="booking-1111"
        bookingReference="PLY-202612-CAN001"
        totalPricePaise={108_000}
        cancellationCutoffMinutes={120}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Cancel Booking/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /Confirm 100% Refund/i }),
    );

    const err = await screen.findByTestId("cancel-booking-error");
    expect(err).toHaveTextContent(
      "Self-service cancellation closes 120 minutes before slot start.",
    );
  });
});
