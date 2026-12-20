"use client";

import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from "@playos/ui";
import {
  apiErrorEnvelopeSchema,
  indianPhoneSchema,
  sixDigitCodeSchema,
  type UserDTO,
} from "@playos/validators";

export interface PhoneOtpFormProps {
  redirectTo?: string;
  onSuccess?: (user: UserDTO) => void;
}

const RESEND_COOLDOWN_SECONDS = 30;
const OTP_LENGTH = 6;

export function PhoneOtpForm({
  redirectTo = "/dashboard/grid",
  onSuccess,
}: PhoneOtpFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [digits, setDigits] = useState("");
  const [otpChars, setOtpChars] = useState<string[]>(
    Array.from({ length: OTP_LENGTH }, () => ""),
  );
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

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

  const submitVerify = useCallback(
    async (code: string) => {
      const validCode = sixDigitCodeSchema.safeParse(code);
      if (!validCode.success) {
        setErrorMessage("Please enter a valid 6-digit OTP.");
        return;
      }

      setIsSubmitting(true);
      setErrorMessage(null);

      try {
        const res = await fetch("/api/auth/otp/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone: fullPhone, otp: validCode.data }),
        });

        const payload = (await res.json()) as {
          success?: boolean;
          user?: UserDTO;
          error?: unknown;
        };

        if (!res.ok) {
          const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
          setErrorMessage(
            parsedErr.success
              ? parsedErr.data.error.message
              : "Invalid or expired OTP.",
          );
          return;
        }

        if (payload.user && onSuccess) {
          onSuccess(payload.user);
        }

        if (payload.user?.role === "player" && redirectTo === "/dashboard/grid") {
          router.push("/");
        } else {
          router.push(redirectTo);
        }
      } catch {
        setErrorMessage("Network error while verifying OTP. Please retry.");
      } finally {
        setIsSubmitting(false);
      }
    },
    [fullPhone, onSuccess, redirectTo, router],
  );

  async function handleSendOtp(e?: React.FormEvent) {
    e?.preventDefault();
    const parsedPhone = indianPhoneSchema.safeParse(fullPhone);
    if (!parsedPhone.success) {
      setErrorMessage(
        "Enter a valid 10-digit Indian mobile number starting with 6–9.",
      );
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
            : "Unable to send OTP. Please try again.",
        );
        return;
      }

      setStep("otp");
      setOtpChars(Array.from({ length: OTP_LENGTH }, () => ""));
      setCooldownSeconds(RESEND_COOLDOWN_SECONDS);
      window.setTimeout(() => {
        otpRefs.current[0]?.focus();
      }, 0);
    } catch {
      setErrorMessage("Network error while requesting OTP. Please retry.");
    } finally {
      setIsSubmitting(false);
    }
  }

  function applyOtpSequence(raw: string, startIndex = 0) {
    const cleaned = raw.replace(/\D/g, "").slice(0, OTP_LENGTH);
    if (!cleaned) {
      return;
    }
    const next = [...otpChars];
    if (cleaned.length > 1) {
      for (let i = 0; i < OTP_LENGTH; i += 1) {
        next[i] = cleaned[i] ?? "";
      }
      setOtpChars(next);
      const joined = next.join("");
      if (joined.length === OTP_LENGTH) {
        void submitVerify(joined);
      } else {
        otpRefs.current[Math.min(cleaned.length, OTP_LENGTH - 1)]?.focus();
      }
      return;
    }

    next[startIndex] = cleaned;
    setOtpChars(next);
    if (startIndex < OTP_LENGTH - 1) {
      otpRefs.current[startIndex + 1]?.focus();
    }
    const joined = next.join("");
    if (joined.length === OTP_LENGTH && next.every((c) => c.length === 1)) {
      void submitVerify(joined);
    }
  }

  function handleOtpChange(index: number, value: string) {
    setErrorMessage(null);
    if (!value) {
      const next = [...otpChars];
      next[index] = "";
      setOtpChars(next);
      return;
    }
    applyOtpSequence(value, index);
  }

  function handleOtpKeyDown(
    index: number,
    event: React.KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === "Backspace" && !otpChars[index] && index > 0) {
      const next = [...otpChars];
      next[index - 1] = "";
      setOtpChars(next);
      otpRefs.current[index - 1]?.focus();
    }
  }

  function handleOtpPaste(event: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text");
    const digitsOnly = pasted.replace(/\D/g, "");
    if (digitsOnly.length > 0) {
      event.preventDefault();
      setErrorMessage(null);
      applyOtpSequence(digitsOnly, 0);
    }
  }

  return (
    <Card className="w-full max-w-md border-border bg-surface shadow-2xl">
      <CardHeader className="space-y-2">
        <CardTitle className="text-2xl font-bold tracking-tight text-foreground">
          PlayOS Venue OS
        </CardTitle>
        <CardDescription>
          {step === "phone"
            ? "Sign in with your Indian mobile number to manage courts, walk-ins, and settlements."
            : `Enter the 6-digit verification code sent to ${fullPhone}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/50 bg-destructive/15 px-3.5 py-2.5 text-sm font-medium text-red-200"
          >
            {errorMessage}
          </div>
        )}

        {step === "phone" ? (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div className="space-y-2">
              <label
                htmlFor="venue-login-phone"
                className="block text-sm font-medium text-foreground"
              >
                Mobile Number
              </label>
              <div className="flex items-center gap-2">
                <span className="inline-flex min-h-[44px] items-center rounded-lg border border-input bg-surface-muted px-3 text-sm font-semibold tabular-nums text-foreground">
                  +91
                </span>
                <Input
                  id="venue-login-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  placeholder="9876543210"
                  value={digits}
                  onChange={(e) => {
                    setErrorMessage(null);
                    setDigits(e.target.value.replace(/\D/g, "").slice(0, 10));
                  }}
                  aria-label="10-digit Indian mobile number"
                  className="tabular-nums tracking-wide"
                />
              </div>
            </div>

            <Button
              type="submit"
              className="w-full"
              disabled={isSubmitting || digits.length !== 10}
            >
              {isSubmitting ? "Sending OTP..." : "Send OTP"}
            </Button>
          </form>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitVerify(otpChars.join(""));
            }}
            className="space-y-5"
          >
            <div className="space-y-2">
              <label className="block text-sm font-medium text-foreground">
                6-Digit OTP
              </label>
              <div
                className="grid grid-cols-6 gap-2"
                role="group"
                aria-label="6-digit OTP input"
              >
                {otpChars.map((char, idx) => (
                  <Input
                    key={idx}
                    ref={(el) => {
                      otpRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={idx === 0 ? "one-time-code" : "off"}
                    maxLength={idx === 0 ? OTP_LENGTH : 1}
                    value={char}
                    aria-label={`OTP digit ${idx + 1}`}
                    onChange={(e) => handleOtpChange(idx, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    onPaste={handleOtpPaste}
                    className="px-0 text-center text-lg font-bold tabular-nums"
                  />
                ))}
              </div>
            </div>

            <Button
              type="submit"
              className="w-full"
              disabled={isSubmitting || otpChars.join("").length !== OTP_LENGTH}
            >
              {isSubmitting ? "Verifying..." : "Verify & Continue"}
            </Button>

            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <button
                type="button"
                onClick={() => {
                  setStep("phone");
                  setErrorMessage(null);
                }}
                className="min-h-[44px] font-medium underline underline-offset-4 hover:text-foreground"
              >
                Change number
              </button>

              <button
                type="button"
                disabled={cooldownSeconds > 0 || isSubmitting}
                onClick={() => void handleSendOtp()}
                className="min-h-[44px] font-semibold tabular-nums text-primary disabled:cursor-not-allowed disabled:text-muted-foreground"
              >
                {cooldownSeconds > 0
                  ? `Resend OTP in ${cooldownSeconds}s`
                  : "Resend OTP"}
              </button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
