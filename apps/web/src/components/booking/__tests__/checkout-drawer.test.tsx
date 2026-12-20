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
import { CheckoutDrawer } from "../CheckoutDrawer";
import type { SelectedCourtSlot } from "../SlotGrid";

const SAMPLE_SELECTION: SelectedCourtSlot = {
  court: {
    id: "11111111-1111-4111-8111-111111111111",
    venueId: "22222222-2222-4222-8222-222222222222",
    name: "Court 1",
    surfaceType: "BWF Synthetic Mat",
    sportId: "33333333-3333-4333-8333-333333333333",
    sportSlug: "badminton",
    sportDisplayName: "Badminton",
    sportAssetKey: "badminton",
    fallbackAssetKey: "badminton",
    slots: [],
  },
  slot: {
    startTime: "18:00",
    endTime: "19:00",
    pricePaise: 70_000,
    status: "available",
  },
};

const SAMPLE_HOLD_RESPONSE = {
  bookingId: "44444444-4444-4444-8444-444444444444",
  bookingReference: "PLY-202612-ABCDEF",
  razorpayOrderId: "order_test_999001",
  expiresAt: new Date(Date.now() + 299_000).toISOString(),
  basePricePaise: 70_000,
  platformFeePaise: 0,
  totalPricePaise: 70_000,
  holdTtlSeconds: 300,
};

describe("CheckoutDrawer", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("creates hold when authenticated, displays ₹0 direct fee & countdown, and opens Razorpay with exact order_id & paise", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => SAMPLE_HOLD_RESPONSE,
    });
    vi.stubGlobal("fetch", fetchMock);

    const onOpenRazorpay = vi.fn();

    render(
      <CheckoutDrawer
        open
        onOpenChange={vi.fn()}
        venueName="Smash Arena Gachibowli"
        selectedDate="2026-12-25"
        selection={SAMPLE_SELECTION}
        initialUser={{ id: "user-1", phone: "+919876543210" }}
        razorpayKeyId="rzp_test_key_123"
        onOpenRazorpay={onOpenRazorpay}
      />,
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/bookings/hold",
        expect.objectContaining({
          method: "POST",
        }),
      );
    });

    expect(await screen.findByText("Platform Fee: ₹0")).toBeInTheDocument();
    expect(screen.getByTestId("checkout-total-inr")).toHaveTextContent("₹700");
    expect(screen.getByTestId("hold-countdown")).toBeInTheDocument();

    const payButton = screen.getByRole("button", { name: /Pay via UPI/i });
    expect(payButton).toBeEnabled();

    fireEvent.click(payButton);
    expect(onOpenRazorpay).toHaveBeenCalledTimes(1);
    expect(onOpenRazorpay).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "rzp_test_key_123",
        order_id: "order_test_999001",
        amount: 70_000,
        currency: "INR",
      }),
    );
  });

  it("disables Pay via UPI and prompts re-selection when 5-minute hold countdown hits 00:00", async () => {
    vi.useFakeTimers();
    const baseNow = new Date("2026-12-25T10:00:00.000Z").getTime();
    vi.setSystemTime(baseNow);

    const shortHold = {
      ...SAMPLE_HOLD_RESPONSE,
      expiresAt: new Date(baseNow + 3_000).toISOString(),
    };

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => shortHold,
      }),
    );

    render(
      <CheckoutDrawer
        open
        onOpenChange={vi.fn()}
        venueName="Smash Arena Gachibowli"
        selectedDate="2026-12-25"
        selection={SAMPLE_SELECTION}
        initialUser={{ id: "user-1", phone: "+919876543210" }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId("hold-countdown")).toHaveTextContent("00:03");
    expect(screen.getByRole("button", { name: /Pay via UPI/i })).toBeEnabled();

    await act(async () => {
      vi.advanceTimersByTime(3_500);
    });

    expect(screen.getByTestId("hold-countdown")).toHaveTextContent("00:00");
    expect(screen.getByTestId("hold-expired-alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Hold Expired/i })).toBeDisabled();
  });

  it("displays conflict recovery banner with retryAfterSeconds and triggers slot grid refresh on 409", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: {
          code: "SLOT_ALREADY_LOCKED",
          message: "This court slot is already reserved or booked.",
          details: { retryAfterSeconds: 245 },
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const onConflictRefresh = vi.fn();

    render(
      <CheckoutDrawer
        open
        onOpenChange={vi.fn()}
        venueName="Smash Arena Gachibowli"
        selectedDate="2026-12-25"
        selection={SAMPLE_SELECTION}
        initialUser={{ id: "user-1", phone: "+919876543210" }}
        onConflictRefresh={onConflictRefresh}
      />,
    );

    const alert = await screen.findByTestId("hold-conflict-alert");
    expect(alert).toHaveTextContent("245s");
    expect(onConflictRefresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Pay via UPI/i })).toBeDisabled();
  });

  it("shows embedded OtpQuickLogin when signed out and triggers booking hold immediately after OTP verification", async () => {
    const fetchMock = vi
      .fn()
      // 1) POST /api/auth/otp/send
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, expiresInSeconds: 300 }),
      })
      // 2) POST /api/auth/otp/verify
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          user: {
            id: "55555555-5555-4555-8555-555555555555",
            phone: "+919876543210",
            role: "player",
            fullName: null,
          },
        }),
      })
      // 3) POST /api/bookings/hold
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => SAMPLE_HOLD_RESPONSE,
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <CheckoutDrawer
        open
        onOpenChange={vi.fn()}
        venueName="Smash Arena Gachibowli"
        selectedDate="2026-12-25"
        selection={SAMPLE_SELECTION}
        initialUser={null}
      />,
    );

    const phoneInput = screen.getByPlaceholderText("9876543210");
    fireEvent.change(phoneInput, { target: { value: "9876543210" } });
    fireEvent.click(screen.getByRole("button", { name: /Get OTP/i }));

    const otpInput = await screen.findByPlaceholderText("6-digit OTP");
    fireEvent.change(otpInput, { target: { value: "123456" } });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/bookings/hold",
        expect.objectContaining({ method: "POST" }),
      );
    });

    expect(
      await screen.findByRole("button", { name: /Pay via UPI/i }),
    ).toBeEnabled();
  });
});
