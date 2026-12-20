"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Button, Input } from "@playos/ui";
import {
  apiErrorEnvelopeSchema,
  indianPhoneSchema,
  sixDigitCodeSchema,
  type UserDTO,
} from "@playos/validators";

export interface OtpQuickLoginProps {
  onAuthenticated: (user: UserDTO) => void;
}

const RESEND_COOLDOWN_SECONDS = 30;

export function OtpQuickLogin({ onAuthenticated }: OtpQuickLoginProps) {
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [digits, setDigits] = useState("");
  const [otp, setOtp] = useState("");
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (cooldownSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const fullPhone = `+91${digits}`;

  const verifyOtpCode = useCallback(
    async (code: string) => {
      const parsedCode = sixDigitCodeSchema.safeParse(code);
      if (!parsedCode.success) {
        setErrorMessage("Enter the 6-digit OTP sent to your phone.");
        return;
      }

      setIsSubmitting(true);
      setErrorMessage(null);

      try {
        const res = await fetch("/api/auth/otp/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone: fullPhone, otp: parsedCode.data }),
        });

        const payload = (await res.json()) as {
          success?: boolean;
          user?: UserDTO;
          error?: unknown;
        };

        if (!res.ok || !payload.user) {
          const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
          setErrorMessage(
            parsedErr.success
              ? parsedErr.data.error.message
              : "Invalid or expired OTP.",
          );
          return;
        }

        onAuthenticated(payload.user);
      } catch {
        setErrorMessage("Network error while verifying OTP. Please retry.");
      } finally {
        setIsSubmitting(false);
      }
    },
    [fullPhone, onAuthenticated],
  );

  async function handleGetOtp(event?: React.FormEvent) {
    event?.preventDefault();
    const parsedPhone = indianPhoneSchema.safeParse(fullPhone);
    if (!parsedPhone.success) {
      setErrorMessage("Enter a valid 10-digit Indian mobile number.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/auth/otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: parsedPhone.data }),
      });

      const payload = (await res.json()) as { success?: boolean; error?: unknown };

      if (!res.ok) {
        const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
        setErrorMessage(
          parsedErr.success
            ? parsedErr.data.error.message
            : "Unable to dispatch OTP.",
        );
        return;
      }

      setStep("otp");
      setOtp("");
      setCooldownSeconds(RESEND_COOLDOWN_SECONDS);
    } catch {
      setErrorMessage("Network error while requesting OTP. Please retry.");
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleOtpInputChange(value: string) {
    setErrorMessage(null);
    const cleaned = value.replace(/\D/g, "").slice(0, 6);
    setOtp(cleaned);
    if (cleaned.length === 6) {
      void verifyOtpCode(cleaned);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface-elevated p-4">
      <div className="space-y-0.5">
        <p className="text-sm font-semibold text-foreground">
          Quick Mobile Verification
        </p>
        <p className="text-xs text-muted-foreground">
          {step === "phone"
            ? "Verify your WhatsApp/mobile number to lock this slot."
            : `Enter the 6-digit OTP sent to ${fullPhone}.`}
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/50 bg-destructive/15 px-3 py-2 text-xs font-medium text-red-200"
        >
          {errorMessage}
        </div>
      )}

      {step === "phone" ? (
        <form onSubmit={handleGetOtp} className="space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex min-h-[44px] items-center rounded-lg border border-input bg-surface px-3 text-sm font-semibold tabular-nums text-foreground">
              +91
            </span>
            <Input
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={10}
              placeholder="9876543210"
              aria-label="Mobile number for quick login"
              value={digits}
              onChange={(e) => {
                setErrorMessage(null);
                setDigits(e.target.value.replace(/\D/g, "").slice(0, 10));
              }}
              className="tabular-nums"
            />
          </div>
          <Button
            type="submit"
            className="w-full"
            disabled={isSubmitting || digits.length !== 10}
          >
            {isSubmitting ? "Sending OTP..." : "Get OTP"}
          </Button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void verifyOtpCode(otp);
          }}
          className="space-y-2.5"
        >
          <Input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="6-digit OTP"
            aria-label="6-digit quick login OTP"
            value={otp}
            onChange={(e) => handleOtpInputChange(e.target.value)}
            className="text-center text-base font-bold tracking-[0.35em] tabular-nums"
          />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <button
              type="button"
              onClick={() => {
                setStep("phone");
                setErrorMessage(null);
              }}
              className="min-h-[44px] underline underline-offset-4 hover:text-foreground"
            >
              Edit number
            </button>
            <button
              type="button"
              disabled={cooldownSeconds > 0 || isSubmitting}
              onClick={() => void handleGetOtp()}
              className="min-h-[44px] font-semibold tabular-nums text-primary disabled:text-muted-foreground"
            >
              {cooldownSeconds > 0
                ? `Resend in ${cooldownSeconds}s`
                : "Resend OTP"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
