"use client";

import Image from "next/image";
import React, { useState } from "react";
import { APP_ASSETS, Badge, formatInrFromPaise } from "@playos/ui";
import {
  CancelBookingDialog,
  type BookingCancellationResult,
} from "./CancelBookingDialog";

export interface BookingPassData {
  bookingId: string;
  bookingReference: string;
  status: string;
  venueName: string;
  venueSlug: string;
  venueAddress: string;
  localityName: string;
  cityName: string;
  courtName: string;
  sportDisplayName: string;
  slotDate: string;
  startTime: string;
  endTime: string;
  basePricePaise: number;
  platformFeePaise: number;
  totalPricePaise: number;
  checkInPin: string;
  qrMatrix: boolean[][];
  checkedInAt: string | null;
  cancellationCutoffMinutes?: number | null;
}

export interface BookingPassCardProps {
  pass: BookingPassData;
}

function formatIstTime12h(hhMm: string): string {
  const [hStr, mStr] = hhMm.slice(0, 5).split(":");
  const hours = Number(hStr);
  const minutes = Number(mStr);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) {
    return hhMm;
  }
  const period = hours >= 12 ? "PM" : "AM";
  const twelveHour = hours % 12 === 0 ? 12 : hours % 12;
  return `${twelveHour}:${minutes.toString().padStart(2, "0")} ${period}`;
}

export function buildWhatsAppShareUrl(pass: BookingPassData): string {
  const timeRange = `${formatIstTime12h(pass.startTime)} - ${formatIstTime12h(pass.endTime)} IST`;
  const text = [
    `PlayOS Court Pass Confirmed!`,
    `Ref: ${pass.bookingReference}`,
    `Venue: ${pass.venueName} (${pass.localityName})`,
    `Court: ${pass.courtName} · ${pass.sportDisplayName}`,
    `When: ${pass.slotDate}, ${timeRange}`,
    `Entry PIN: ${pass.checkInPin}`,
    `Total Paid: ${formatInrFromPaise(pass.totalPricePaise)}`,
  ].join("\n");

  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

function resolveStatusLabel(status: string): {
  label: string;
  variant: "verified" | "held" | "booked" | "secondary";
} {
  switch (status) {
    case "confirmed":
      return { label: "Booking Confirmed", variant: "verified" };
    case "checked_in":
      return { label: "Checked In", variant: "verified" };
    case "pending_payment":
      return { label: "Payment Pending", variant: "held" };
    case "cancelled":
    case "expired":
      return {
        label: status === "cancelled" ? "Cancelled & Refunded" : "Expired",
        variant: "booked",
      };
    default:
      return { label: status, variant: "secondary" };
  }
}

export function BookingPassCard({ pass }: BookingPassCardProps) {
  const [currentStatus, setCurrentStatus] = useState(pass.status);
  const [cancellationReceipt, setCancellationReceipt] =
    useState<BookingCancellationResult | null>(null);

  const statusMeta = resolveStatusLabel(currentStatus);
  const matrixSize = pass.qrMatrix.length || 21;
  const timeRange = `${formatIstTime12h(pass.startTime)} – ${formatIstTime12h(pass.endTime)} IST`;
  const whatsappUrl = buildWhatsAppShareUrl(pass);

  return (
    <article
      data-testid="booking-pass-card"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg"
    >
      {/* Header Banner */}
      <div className="border-b border-slate-100 bg-slate-900 px-6 py-5 text-white">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <Badge
              variant={statusMeta.variant}
              className="border-emerald-400/40 bg-emerald-500/20 text-emerald-200"
            >
              {statusMeta.label}
            </Badge>
            <h1 className="text-xl font-bold tracking-tight text-white">
              {pass.venueName}
            </h1>
            <p className="text-xs text-slate-300">
              {pass.venueAddress}, {pass.localityName}, {pass.cityName}
            </p>
          </div>

          <Image
            src={APP_ASSETS.emptyStates.confirmedBadge}
            alt="Verified Booking Badge"
            width={64}
            height={64}
            className="h-16 w-16 shrink-0 rounded-xl bg-white/5 object-contain p-1"
          />
        </div>
      </div>

      {/* Booking Reference & Slot Timing */}
      <div className="grid gap-4 border-b border-dashed border-slate-200 bg-slate-50 px-6 py-4 sm:grid-cols-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Booking Reference
          </p>
          <p
            data-testid="booking-reference"
            className="mt-0.5 font-mono text-sm font-bold text-slate-900"
          >
            {pass.bookingReference}
          </p>
        </div>

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Court & Sport
          </p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900">
            {pass.courtName} · {pass.sportDisplayName}
          </p>
        </div>

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Date & IST Time
          </p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900">
            {pass.slotDate} · {timeRange}
          </p>
        </div>

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Amount Paid
          </p>
          <p
            data-testid="booking-paid-amount"
            className="mt-0.5 text-base font-bold tabular-nums text-emerald-700"
          >
            {formatInrFromPaise(pass.totalPricePaise)}
          </p>
        </div>
      </div>

      {/* Scannable SVG QR & Offline 6-Digit Check-in PIN */}
      <div className="flex flex-col items-center gap-5 px-6 py-6 sm:flex-row sm:justify-between">
        <div
          data-testid="qr-quiet-zone"
          className="rounded-2xl border-2 border-slate-200 bg-white p-4 shadow-sm"
        >
          <svg
            role="img"
            aria-label={`QR Entry Pass for ${pass.bookingReference}`}
            viewBox={`0 0 ${matrixSize} ${matrixSize}`}
            className="h-44 w-44"
            shapeRendering="crispEdges"
          >
            <rect width={matrixSize} height={matrixSize} fill="#ffffff" />
            {pass.qrMatrix.map((row, rowIdx) =>
              row.map((filled, colIdx) =>
                filled ? (
                  <rect
                    key={`${rowIdx}-${colIdx}`}
                    x={colIdx}
                    y={rowIdx}
                    width={1}
                    height={1}
                    fill="#0f172a"
                  />
                ) : null,
              ),
            )}
          </svg>
        </div>

        <div className="flex flex-1 flex-col items-center text-center sm:items-start sm:text-left">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Offline Check-In PIN
          </p>
          <p
            data-testid="checkin-pin"
            className="mt-1 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-2.5 font-mono text-3xl font-extrabold tracking-[0.22em] tabular-nums text-emerald-900"
          >
            {pass.checkInPin}
          </p>
          <p className="mt-2 max-w-xs text-xs text-slate-500">
            Show this QR pass or 6-digit PIN at the venue desk to check in
            for your slot.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
            >
              Share Details on WhatsApp
            </a>
            <a
              href={`/v/${pass.venueSlug}`}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              Book Another Slot
            </a>
            {currentStatus === "confirmed" && (
              <CancelBookingDialog
                bookingId={pass.bookingId}
                bookingReference={pass.bookingReference}
                totalPricePaise={pass.totalPricePaise}
                cancellationCutoffMinutes={pass.cancellationCutoffMinutes}
                onCancelled={(res) => {
                  setCurrentStatus("cancelled");
                  setCancellationReceipt(res);
                }}
              />
            )}
          </div>
          {cancellationReceipt && (
            <div
              role="status"
              data-testid="pass-refund-receipt"
              className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900"
            >
              <strong>Cancelled & Refunded:</strong>{" "}
              {formatInrFromPaise(cancellationReceipt.amountRefundedPaise)} ·{" "}
              <span className="font-mono">{cancellationReceipt.refundId}</span>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
