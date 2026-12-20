// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhoneOtpForm } from "../PhoneOtpForm";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
  }),
}));

describe("PhoneOtpForm", () => {
  beforeEach(() => {
    pushMock.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("validates 10-digit Indian mobile numbers and disables Send OTP until valid", () => {
    render(<PhoneOtpForm />);

    const phoneInput = screen.getByLabelText("10-digit Indian mobile number");
    const sendButton = screen.getByRole("button", { name: "Send OTP" });

    expect(sendButton).toBeDisabled();

    fireEvent.change(phoneInput, { target: { value: "1234567890" } });
    expect(sendButton).toBeEnabled();

    fireEvent.click(sendButton);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /valid 10-digit Indian mobile number/i,
    );
  });

  it("starts 30-second resend countdown, supports 6-digit OTP paste auto-submit, and redirects", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, message: "OTP sent" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          user: {
            id: "11111111-1111-4111-8111-111111111111",
            phone: "+919876543210",
            fullName: "Venue Owner",
            role: "venue_owner",
          },
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<PhoneOtpForm />);

    fireEvent.change(screen.getByLabelText("10-digit Indian mobile number"), {
      target: { value: "9876543210" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send OTP" }));
    });

    const resendBtn = screen.getByRole("button", { name: /Resend OTP in 30s/i });
    expect(resendBtn).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(
      screen.getByRole("button", { name: /Resend OTP in 25s/i }),
    ).toBeDisabled();

    const firstDigit = screen.getByLabelText("OTP digit 1");
    await act(async () => {
      fireEvent.paste(firstDigit, {
        clipboardData: {
          getData: () => "482910",
        },
      });
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/auth/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "+919876543210", otp: "482910" }),
    });
    expect(pushMock).toHaveBeenCalledWith("/dashboard/grid");
  });

  it("displays 429 rate-limit and 401 invalid-OTP inline error banners", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({
          error: {
            code: "TOO_MANY_REQUESTS",
            message: "Too many OTP requests. Please retry after 540 seconds.",
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, message: "OTP sent" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({
          error: {
            code: "UNAUTHORIZED",
            message: "Invalid or expired OTP.",
          },
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<PhoneOtpForm />);

    fireEvent.change(screen.getByLabelText("10-digit Indian mobile number"), {
      target: { value: "9876543210" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send OTP" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/Too many OTP requests/i);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send OTP" }));
    });

    await act(async () => {
      fireEvent.paste(screen.getByLabelText("OTP digit 1"), {
        clipboardData: { getData: () => "000000" },
      });
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Invalid or expired OTP/i,
    );
  });
});
