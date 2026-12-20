"use client";

import React, { useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  formatInrFromPaise,
} from "@playos/ui";
import { apiErrorEnvelopeSchema } from "@playos/validators";

export interface BookingCancellationResult {
  refundId: string;
  amountRefundedPaise: number;
}

export interface CancelBookingDialogProps {
  bookingId: string;
  bookingReference: string;
  totalPricePaise: number;
  cancellationCutoffMinutes?: number | null;
  onCancelled?: (result: BookingCancellationResult) => void;
}

export function CancelBookingDialog({
  bookingId,
  bookingReference,
  totalPricePaise,
  cancellationCutoffMinutes = null,
  onCancelled,
}: CancelBookingDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [refundResult, setRefundResult] =
    useState<BookingCancellationResult | null>(null);

  const formattedRefund = formatInrFromPaise(totalPricePaise);

  async function handleConfirmCancel() {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await fetch(
        `/api/bookings/${encodeURIComponent(bookingId)}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "Player self-service cancellation" }),
        },
      );

      const payload = (await res.json()) as {
        refundId?: string;
        amountRefundedPaise?: number;
        error?: unknown;
      };

      if (!res.ok) {
        const parsedErr = apiErrorEnvelopeSchema.safeParse(payload);
        setErrorMessage(
          parsedErr.success
            ? parsedErr.data.error.message
            : "Unable to cancel booking right now.",
        );
        return;
      }

      const result: BookingCancellationResult = {
        refundId: payload.refundId ?? "refund_processed",
        amountRefundedPaise: payload.amountRefundedPaise ?? totalPricePaise,
      };
      setRefundResult(result);
      setOpen(false);
      onCancelled?.(result);
    } catch {
      setErrorMessage("Network error cancelling booking. Please retry.");
    } finally {
      setSubmitting(false);
    }
  }

  if (refundResult) {
    return (
      <div
        role="status"
        data-testid="cancel-refund-receipt"
        className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900"
      >
        <Badge
          variant="verified"
          className="border-emerald-300 bg-emerald-600 text-white"
        >
          Cancelled & Refunded
        </Badge>
        <span className="font-semibold tabular-nums">
          {formatInrFromPaise(refundResult.amountRefundedPaise)}
        </span>
        <span className="font-mono text-emerald-800">
          Refund ID: {refundResult.refundId}
        </span>
      </div>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setErrorMessage(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="min-h-[44px] border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
        >
          Cancel Booking
        </Button>
      </DialogTrigger>

      <DialogContent className="border-slate-200 bg-white text-slate-900 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-slate-900">
            Cancel Booking {bookingReference}?
          </DialogTitle>
          <DialogDescription className="text-sm text-slate-600">
            Your court slot will be released immediately and refunded to your
            original UPI source.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div
            data-testid="refund-guarantee-banner"
            className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm font-semibold text-emerald-900"
          >
            100% Full Refund ({formattedRefund} — ₹0 Fee Retained)
          </div>

          {typeof cancellationCutoffMinutes === "number" && (
            <p className="text-xs text-slate-500">
              Free self-service cancellation is open up to{" "}
              <span className="font-semibold text-slate-700">
                {cancellationCutoffMinutes} minutes
              </span>{" "}
              before slot start time.
            </p>
          )}

          {errorMessage && (
            <div
              role="alert"
              data-testid="cancel-booking-error"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
            >
              {errorMessage}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
            disabled={submitting}
          >
            Keep Booking
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={submitting}
            onClick={() => void handleConfirmCancel()}
            className="min-h-[44px]"
          >
            {submitting
              ? "Processing Refund..."
              : `Confirm 100% Refund (${formattedRefund})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
