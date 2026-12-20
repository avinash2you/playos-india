"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  apiErrorEnvelopeSchema,
  holdBookingResponseSchema,
  type HoldBookingResponse,
  type UserDTO,
} from "@playos/validators";
import {
  Badge,
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  formatInrFromPaise,
} from "@playos/ui";
import { OtpQuickLogin } from "./OtpQuickLogin";
import { formatIstTimeLabel, type SelectedCourtSlot } from "./SlotGrid";

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function AlertIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" x2="12" y1="8" y2="12" />
      <line x1="12" x2="12.01" y1="16" y2="16" />
    </svg>
  );
}

function SmartphoneIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect width="14" height="20" x="5" y="2" rx="2" ry="2" />
      <path d="M12 18h.01" />
    </svg>
  );
}

function ShieldCheckIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

export interface RazorpaySuccessPayload {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: "INR";
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    contact?: string;
  };
  theme?: {
    color?: string;
  };
  config?: {
    display: {
      blocks: {
        upi: {
          name: string;
          instruments: Array<{ method: "upi" }>;
        };
      };
      sequence: string[];
      preferences: {
        show_default_blocks: boolean;
      };
    };
  };
  handler?: (payload: RazorpaySuccessPayload) => void;
}

interface RazorpayInstance {
  open: () => void;
}

type RazorpayConstructor = new (
  options: RazorpayCheckoutOptions,
) => RazorpayInstance;

interface WindowWithRazorpay extends Window {
  Razorpay?: RazorpayConstructor;
}

export interface CheckoutDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  venueName: string;
  selectedDate: string;
  selection: SelectedCourtSlot | null;
  bookingSource?: "direct_link" | "marketplace";
  initialUser?: Pick<UserDTO, "id" | "phone"> | null;
  razorpayKeyId?: string;
  onConflictRefresh?: () => void | Promise<void>;
  onOpenRazorpay?: (options: RazorpayCheckoutOptions) => void;
  onPaymentSuccess?: (bookingId: string) => void;
}

export function formatCountdownMmSs(remainingSeconds: number): string {
  const clamped = Math.max(0, Math.floor(remainingSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

function computeRemainingSeconds(expiresAtIso: string): number {
  const targetMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(targetMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
}

async function loadRazorpayCheckoutScript(): Promise<RazorpayConstructor | null> {
  if (typeof window === "undefined") {
    return null;
  }
  const existing = (window as WindowWithRazorpay).Razorpay;
  if (existing) {
    return existing;
  }

  return new Promise((resolve) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existingScript) {
      existingScript.addEventListener("load", () => {
        resolve((window as WindowWithRazorpay).Razorpay ?? null);
      });
      existingScript.addEventListener("error", () => resolve(null));
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => {
      resolve((window as WindowWithRazorpay).Razorpay ?? null);
    };
    script.onerror = () => resolve(null);
    document.body.appendChild(script);
  });
}

export function CheckoutDrawer({
  open,
  onOpenChange,
  venueName,
  selectedDate,
  selection,
  bookingSource = "direct_link",
  initialUser = null,
  razorpayKeyId = "",
  onConflictRefresh,
  onOpenRazorpay,
  onPaymentSuccess,
}: CheckoutDrawerProps) {
  const [user, setUser] = useState<Pick<UserDTO, "id" | "phone"> | null>(
    initialUser,
  );
  const [holding, setHolding] = useState(false);
  const [holdData, setHoldData] = useState<HoldBookingResponse | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [launchingPayment, setLaunchingPayment] = useState(false);

  const activeRequestKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setUser(initialUser);
  }, [initialUser]);

  const requestHold = useCallback(
    async (
      currentSelection: SelectedCourtSlot,
      currentUser: Pick<UserDTO, "id" | "phone">,
    ) => {
      const requestKey = `${currentUser.id}:${currentSelection.court.id}:${selectedDate}:${currentSelection.slot.startTime}`;
      if (activeRequestKeyRef.current === requestKey) {
        return;
      }
      activeRequestKeyRef.current = requestKey;
      setHolding(true);
      setConflictMessage(null);
      setErrorMessage(null);

      try {
        const res = await fetch("/api/bookings/hold", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            courtId: currentSelection.court.id,
            slotDate: selectedDate,
            startTime: currentSelection.slot.startTime,
            bookingSource,
          }),
        });

        const payload = (await res.json()) as unknown;

        if (res.status === 409) {
          const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
          const retryAfterSeconds =
            parsedErr.success &&
            parsedErr.data.error.details &&
            typeof parsedErr.data.error.details.retryAfterSeconds === "number"
              ? parsedErr.data.error.details.retryAfterSeconds
              : null;

          const baseMsg = parsedErr.success
            ? parsedErr.data.error.message
            : "This slot was just reserved by another player.";

          setConflictMessage(
            retryAfterSeconds !== null
              ? `${baseMsg} Retry available in ${retryAfterSeconds}s or choose another slot.`
              : baseMsg,
          );
          setHoldData(null);
          setRemainingSeconds(0);
          await onConflictRefresh?.();
          return;
        }

        if (!res.ok) {
          const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
          setErrorMessage(
            parsedErr.success
              ? parsedErr.data.error.message
              : "Could not lock slot for checkout. Please retry.",
          );
          setHoldData(null);
          return;
        }

        const parsedHold = holdBookingResponseSchema.safeParse(payload);
        if (!parsedHold.success) {
          setErrorMessage("Unexpected booking hold response from server.");
          setHoldData(null);
          return;
        }

        setHoldData(parsedHold.data);
        setRemainingSeconds(computeRemainingSeconds(parsedHold.data.expiresAt));
      } catch {
        setErrorMessage("Network error locking slot. Please try again.");
        setHoldData(null);
      } finally {
        setHolding(false);
      }
    },
    [bookingSource, onConflictRefresh, selectedDate],
  );

  // Reset transient checkout state when closed or when selection changes.
  useEffect(() => {
    if (!open || !selection) {
      activeRequestKeyRef.current = null;
      setHoldData(null);
      setRemainingSeconds(0);
      setConflictMessage(null);
      setErrorMessage(null);
      setHolding(false);
      return;
    }

    if (user) {
      void requestHold(selection, user);
    }
  }, [open, selection, user, requestHold]);

  // Live countdown synchronized directly to `holdData.expiresAt`.
  useEffect(() => {
    if (!open || !holdData) {
      return;
    }

    setRemainingSeconds(computeRemainingSeconds(holdData.expiresAt));

    const timerId = window.setInterval(() => {
      const next = computeRemainingSeconds(holdData.expiresAt);
      setRemainingSeconds(next);
      if (next <= 0) {
        window.clearInterval(timerId);
      }
    }, 1000);

    return () => {
      window.clearInterval(timerId);
    };
  }, [open, holdData]);

  const basePricePaise =
    holdData?.basePricePaise ?? selection?.slot.pricePaise ?? 0;
  const platformFeePaise = holdData?.platformFeePaise ?? 0;
  const totalPricePaise =
    holdData?.totalPricePaise ?? basePricePaise + platformFeePaise;

  const isExpired = Boolean(holdData) && remainingSeconds <= 0;
  const canPay =
    Boolean(user) &&
    Boolean(holdData) &&
    !holding &&
    !isExpired &&
    !conflictMessage &&
    !launchingPayment;

  const slotLabel = useMemo(() => {
    if (!selection) {
      return "";
    }
    return `${formatIstTimeLabel(selection.slot.startTime)} – ${formatIstTimeLabel(selection.slot.endTime)} IST`;
  }, [selection]);

  function handleOtpAuthenticated(authenticatedUser: UserDTO) {
    const nextUser = {
      id: authenticatedUser.id,
      phone: authenticatedUser.phone,
    };
    setUser(nextUser);
  }

  async function handlePayViaUpi() {
    if (!holdData || !selection || !canPay) {
      return;
    }
    setLaunchingPayment(true);
    setErrorMessage(null);

    const options: RazorpayCheckoutOptions = {
      key: razorpayKeyId,
      amount: holdData.totalPricePaise,
      currency: "INR",
      name: venueName,
      description: `${holdData.bookingReference} • ${selection.court.name} (${slotLabel})`,
      order_id: holdData.razorpayOrderId,
      prefill: user?.phone ? { contact: user.phone } : undefined,
      theme: {
        color: "#059669",
      },
      config: {
        display: {
          blocks: {
            upi: {
              name: "Pay via UPI",
              instruments: [{ method: "upi" }],
            },
          },
          sequence: ["block.upi"],
          preferences: {
            show_default_blocks: true,
          },
        },
      },
      handler: () => {
        if (onPaymentSuccess) {
          onPaymentSuccess(holdData.bookingId);
          return;
        }
        window.location.assign(`/bookings/${holdData.bookingId}`);
      },
    };

    try {
      if (onOpenRazorpay) {
        onOpenRazorpay(options);
        return;
      }

      const RazorpayCtor = await loadRazorpayCheckoutScript();
      if (!RazorpayCtor) {
        setErrorMessage(
          "Unable to load Razorpay UPI checkout. Please retry in a moment.",
        );
        return;
      }

      const instance = new RazorpayCtor(options);
      instance.open();
    } finally {
      setLaunchingPayment(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="mx-auto max-w-2xl border-slate-200 bg-white text-slate-900"
      >
        <SheetHeader className="pr-10">
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="text-lg font-bold text-slate-900">
              Complete Court Booking
            </SheetTitle>
            {bookingSource === "direct_link" && platformFeePaise === 0 && (
              <Badge
                variant="available"
                className="border-emerald-200 bg-emerald-50 text-emerald-700"
              >
                Platform Fee: ₹0
              </Badge>
            )}
          </div>
          <SheetDescription className="text-sm text-slate-500">
            {venueName}
          </SheetDescription>
        </SheetHeader>

        {selection && (
          <div className="mt-4 space-y-4">
            {/* Court & Slot Summary */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {selection.court.name} · {selection.court.sportDisplayName}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {selectedDate} · {slotLabel}
                  </p>
                </div>

                {holdData && (
                  <div
                    role="timer"
                    aria-label="Hold expiry countdown"
                    className={
                      isExpired
                        ? "inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-bold tabular-nums text-red-700"
                        : "inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-bold tabular-nums text-amber-800"
                    }
                  >
                    <ClockIcon className="h-3.5 w-3.5" />
                    <span data-testid="hold-countdown">
                      {formatCountdownMmSs(remainingSeconds)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Fee Breakdown in integer paise */}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5 text-sm">
              <div className="flex items-center justify-between text-slate-600">
                <span>Court Fee</span>
                <span className="font-medium tabular-nums text-slate-900">
                  {formatInrFromPaise(basePricePaise)}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Platform Fee</span>
                <span className="font-medium tabular-nums text-emerald-700">
                  {formatInrFromPaise(platformFeePaise)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-base font-bold text-slate-900">
                <span>Total Payable</span>
                <span
                  data-testid="checkout-total-inr"
                  className="tabular-nums text-slate-950"
                >
                  {formatInrFromPaise(totalPricePaise)}
                </span>
              </div>
            </div>

            {/* Conflict Toast / Alert */}
            {conflictMessage && (
              <div
                role="alert"
                data-testid="hold-conflict-alert"
                className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
              >
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div className="space-y-2">
                  <p className="font-medium">{conflictMessage}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenChange(false)}
                  >
                    Select Another Slot
                  </Button>
                </div>
              </div>
            )}

            {/* Generic Error */}
            {errorMessage && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-700"
              >
                {errorMessage}
              </div>
            )}

            {/* Expired Hold Prompt */}
            {isExpired && !conflictMessage && (
              <div
                role="alert"
                data-testid="hold-expired-alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
              >
                <p className="font-semibold">Slot hold expired (00:00)</p>
                <p className="mt-0.5 text-xs">
                  Please close this drawer and select another available slot.
                </p>
              </div>
            )}

            {/* Inline Quick OTP Login if signed out */}
            {!user ? (
              <OtpQuickLogin onAuthenticated={handleOtpAuthenticated} />
            ) : (
              <div className="space-y-3">
                <Button
                  type="button"
                  size="lg"
                  disabled={!canPay}
                  onClick={() => void handlePayViaUpi()}
                  className="min-h-[48px] w-full bg-emerald-600 text-base font-semibold text-white hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500"
                >
                  <SmartphoneIcon className="mr-2 h-4 w-4" />
                  {holding
                    ? "Locking Slot..."
                    : isExpired
                      ? "Hold Expired — Re-select Slot"
                      : launchingPayment
                        ? "Opening UPI..."
                        : `Pay via UPI · ${formatInrFromPaise(totalPricePaise)}`}
                </Button>

                <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500">
                  <ShieldCheckIcon className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    Instant WhatsApp QR pass & 6-digit PIN after payment
                  </span>
                </p>
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
