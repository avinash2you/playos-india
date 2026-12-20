// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserDTO } from "@playos/validators";
import { OtpQuickLogin } from "../OtpQuickLogin";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OtpQuickLogin inline checkout widget", () => {
  it("authenticates inline without page reload and preserves parent slot selection state", async () => {
    const verifiedUser: UserDTO = {
      id: "11111111-1111-4111-8111-111111111111",
      phone: "+919876543210",
      fullName: "Player One",
      role: "player",
    };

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
        json: async () => ({ success: true, user: verifiedUser }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const onAuthenticatedSpy = vi.fn();

    function ParentCheckoutDrawerHarness() {
      const [selectedSlot] = useState("2026-12-21T18:00");
      const [user, setUser] = useState<UserDTO | null>(null);

      return (
        <div>
          <span data-testid="selected-slot">{selectedSlot}</span>
          {user ? (
            <span data-testid="authed-user">{user.phone}</span>
          ) : (
            <OtpQuickLogin
              onAuthenticated={(u) => {
                setUser(u);
                onAuthenticatedSpy(u);
              }}
            />
          )}
        </div>
      );
    }

    render(<ParentCheckoutDrawerHarness />);

    fireEvent.change(screen.getByLabelText("Mobile number for quick login"), {
      target: { value: "9876543210" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Get OTP" }));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText("6-digit quick login OTP"), {
        target: { value: "482910" },
      });
    });

    expect(onAuthenticatedSpy).toHaveBeenCalledWith(verifiedUser);
    expect(screen.getByTestId("selected-slot")).toHaveTextContent(
      "2026-12-21T18:00",
    );
    expect(screen.getByTestId("authed-user")).toHaveTextContent("+919876543210");
  });
});
