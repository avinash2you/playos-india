"use client";

import React, { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  cn,
  formatInrFromPaise,
} from "@playos/ui";
import { apiErrorEnvelopeSchema, indianPhoneSchema } from "@playos/validators";

export interface WalkInDialogTarget {
  courtId: string;
  courtName: string;
  sportDisplayName: string;
  slotDate: string;
  startTime: string;
  endTime: string;
  pricePaise: number;
}

export interface WalkInDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: WalkInDialogTarget | null;
  onConfirmed: () => void | Promise<void>;
  onConflict: (message: string) => void | Promise<void>;
}

function formatTime12h(hhMm: string): string {
  const [hStr, mStr] = hhMm.slice(0, 5).split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m)) {
    return hhMm;
  }
  const suffix = h >= 12 ? "PM" : "AM";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}:${m.toString().padStart(2, "0")} ${suffix}`;
}

export function WalkInDialog({
  open,
  onOpenChange,
  target,
  onConfirmed,
  onConflict,
}: WalkInDialogProps) {
  const [phoneDigits, setPhoneDigits] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "direct_upi">(
    "cash",
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPhoneDigits("");
      setCustomerName("");
      setPaymentMethod("cash");
      setErrorMessage(null);
      setSubmitting(false);
    }
  }, [open]);

  async function handleConfirmWalkIn(event: React.FormEvent) {
    event.preventDefault();
    if (!target || submitting) {
      return;
    }

    const fullPhone = `+91${phoneDigits.replace(/\D/g, "").slice(0, 10)}`;
    const parsedPhone = indianPhoneSchema.safeParse(fullPhone);
    if (!parsedPhone.success) {
      setErrorMessage("Enter a valid 10-digit Indian mobile number.");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/venue-os/walk-ins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courtId: target.courtId,
          slotDate: target.slotDate,
          startTime: target.startTime,
          customerPhone: parsedPhone.data,
          customerName: customerName.trim() || undefined,
          paymentMethod,
        }),
      });

      const payload = (await res.json()) as unknown;

      if (res.status === 409) {
        const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
        const message = parsedErr.success
          ? parsedErr.data.error.message
          : "This slot is currently locked by another player.";
        await onConflict(message);
        onOpenChange(false);
        return;
      }

      if (!res.ok) {
        const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
        setErrorMessage(
          parsedErr.success
            ? parsedErr.data.error.message
            : "Failed to record walk-in reservation.",
        );
        return;
      }

      await onConfirmed();
      onOpenChange(false);
    } catch {
      setErrorMessage("Network error saving walk-in booking. Please retry.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-slate-200 bg-white text-slate-900 sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle className="text-lg font-bold text-slate-900">
              1-Tap Walk-In Booking
            </DialogTitle>
            <Badge
              variant="available"
              className="border-emerald-200 bg-emerald-50 text-emerald-700"
            >
              0% Fee
            </Badge>
          </div>
          <DialogDescription className="text-sm text-slate-500">
            Instant front-desk reservation with WhatsApp pass & ledger entry.
          </DialogDescription>
        </DialogHeader>

        {target && (
          <form onSubmit={handleConfirmWalkIn} className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {target.courtName} · {target.sportDisplayName}
                </p>
                <p className="text-xs text-slate-500">
                  {target.slotDate} · {formatTime12h(target.startTime)} –{" "}
                  {formatTime12h(target.endTime)} IST
                </p>
              </div>
              <p
                data-testid="walkin-price-inr"
                className="text-lg font-bold tabular-nums text-emerald-700"
              >
                {formatInrFromPaise(target.pricePaise)}
              </p>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
              >
                {errorMessage}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="walkin-phone"
                className="text-xs font-semibold uppercase tracking-wide text-slate-600"
              >
                Player Mobile (+91)
              </label>
              <div className="flex items-center gap-2">
                <span className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-slate-100 px-3 text-sm font-semibold tabular-nums text-slate-700">
                  +91
                </span>
                <Input
                  id="walkin-phone"
                  type="tel"
                  inputMode="numeric"
                  placeholder="9876543210"
                  maxLength={10}
                  value={phoneDigits}
                  onChange={(e) => {
                    setErrorMessage(null);
                    setPhoneDigits(
                      e.target.value.replace(/\D/g, "").slice(0, 10),
                    );
                  }}
                  required
                  className="min-h-[44px] border-slate-300 bg-white text-slate-900"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="walkin-name"
                className="text-xs font-semibold uppercase tracking-wide text-slate-600"
              >
                Player Name (Optional)
              </label>
              <Input
                id="walkin-name"
                type="text"
                placeholder="Walk-in player name"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="min-h-[44px] border-slate-300 bg-white text-slate-900"
              />
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Desk Collection Mode
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={paymentMethod === "cash"}
                  onClick={() => setPaymentMethod("cash")}
                  className={cn(
                    "min-h-[44px] rounded-xl border text-sm font-semibold transition-colors",
                    paymentMethod === "cash"
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
                  )}
                >
                  Cash
                </button>
                <button
                  type="button"
                  aria-pressed={paymentMethod === "direct_upi"}
                  onClick={() => setPaymentMethod("direct_upi")}
                  className={cn(
                    "min-h-[44px] rounded-xl border text-sm font-semibold transition-colors",
                    paymentMethod === "direct_upi"
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
                  )}
                >
                  UPI
                </button>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] bg-emerald-600 font-semibold text-white hover:bg-emerald-700"
              >
                {submitting ? "Confirming..." : "Confirm Walk-In"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
