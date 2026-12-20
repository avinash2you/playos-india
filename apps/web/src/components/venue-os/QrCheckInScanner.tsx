"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Input, cn } from "@playos/ui";
import { apiErrorEnvelopeSchema } from "@playos/validators";

export interface CheckInCourtOption {
  id: string;
  name: string;
  venueId: string;
  venueName: string;
  sportDisplayName: string;
}

export interface CheckInSuccessResult {
  id: string;
  bookingReference: string;
  courtId: string;
  slotDate: string;
  startTime: string;
  endTime: string;
  status: string;
  checkedInAt: string;
}

export interface QrCheckInScannerProps {
  initialCourts?: readonly CheckInCourtOption[];
}

interface BarcodeDetectorLike {
  detect: (
    source: HTMLVideoElement,
  ) => Promise<Array<{ rawValue?: string }>>;
}

interface WindowWithBarcodeDetector extends Window {
  BarcodeDetector?: new (options: {
    formats: string[];
  }) => BarcodeDetectorLike;
}

const KEYPAD_KEYS = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "CLEAR",
  "0",
  "BACK",
] as const;

export function QrCheckInScanner({
  initialCourts = [],
}: QrCheckInScannerProps) {
  const [courts] = useState<CheckInCourtOption[]>(() => [...initialCourts]);
  const [selectedCourtId, setSelectedCourtId] = useState<string>(
    initialCourts[0]?.id ?? "",
  );
  const [mode, setMode] = useState<"qr" | "pin">("qr");
  const [qrInput, setQrInput] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [cameraStatus, setCameraStatus] = useState<
    "idle" | "active" | "unavailable"
  >("idle");
  const [submitting, setSubmitting] = useState(false);
  const [successResult, setSuccessResult] =
    useState<CheckInSuccessResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const submittingRef = useRef(false);

  const selectedCourt = useMemo(
    () => courts.find((c) => c.id === selectedCourtId) ?? null,
    [courts, selectedCourtId],
  );

  const submitCheckIn = useCallback(
    async (payload: { qrSecret?: string; pin?: string }) => {
      if (!selectedCourtId || submittingRef.current) {
        return;
      }
      submittingRef.current = true;
      setSubmitting(true);
      setErrorMessage(null);
      setSuccessResult(null);

      try {
        const res = await fetch("/api/venue-os/check-in", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            courtId: selectedCourtId,
            ...payload,
          }),
        });

        const body = (await res.json()) as {
          booking?: CheckInSuccessResult;
          error?: unknown;
        };

        if (!res.ok || !body.booking) {
          const parsedErr = apiErrorEnvelopeSchema.safeParse(body);
          setErrorMessage(
            parsedErr.success
              ? parsedErr.data.error.message
              : "Check-in verification failed.",
          );
          return;
        }

        setSuccessResult(body.booking);
        setQrInput("");
        setPinInput("");
      } catch {
        setErrorMessage("Network error verifying check-in. Please retry.");
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [selectedCourtId],
  );

  // Camera viewfinder & optional BarcodeDetector loop when QR tab is active.
  useEffect(() => {
    if (mode !== "qr" || !selectedCourtId) {
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let scanTimer: number | null = null;

    async function startCamera() {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setCameraStatus("unavailable");
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setCameraStatus("active");

        const DetectorCtor = (window as WindowWithBarcodeDetector)
          .BarcodeDetector;
        if (DetectorCtor && videoRef.current) {
          const detector = new DetectorCtor({ formats: ["qr_code"] });
          scanTimer = window.setInterval(() => {
            if (!videoRef.current || submittingRef.current) {
              return;
            }
            void detector
              .detect(videoRef.current)
              .then((codes) => {
                const rawValue = codes[0]?.rawValue?.trim();
                if (rawValue) {
                  void submitCheckIn({ qrSecret: rawValue });
                }
              })
              .catch(() => undefined);
          }, 500);
        }
      } catch {
        if (!cancelled) {
          setCameraStatus("unavailable");
        }
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      if (scanTimer !== null) {
        window.clearInterval(scanTimer);
      }
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [mode, selectedCourtId, submitCheckIn]);

  function handleKeypadPress(key: (typeof KEYPAD_KEYS)[number]) {
    setErrorMessage(null);
    if (key === "CLEAR") {
      setPinInput("");
      return;
    }
    if (key === "BACK") {
      setPinInput((prev) => prev.slice(0, -1));
      return;
    }
    setPinInput((prev) => (prev.length < 6 ? `${prev}${key}` : prev));
  }

  if (courts.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        No active courts found for check-in. Add courts in the Inventory tab
        first.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      {/* DB-Driven Court Selector */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <label
          htmlFor="checkin-court-select"
          className="block text-xs font-semibold uppercase tracking-wide text-slate-500"
        >
          Active Check-In Court
        </label>
        <select
          id="checkin-court-select"
          aria-label="Select Court for Check-In"
          value={selectedCourtId}
          onChange={(e) => {
            setSelectedCourtId(e.target.value);
            setSuccessResult(null);
            setErrorMessage(null);
          }}
          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
        >
          {courts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.venueName} — {c.name} ({c.sportDisplayName})
            </option>
          ))}
        </select>
      </div>

      {/* Mode Switch Tabs */}
      <div
        role="tablist"
        aria-label="Check-in verification mode"
        className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-slate-100 p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "qr"}
          onClick={() => {
            setMode("qr");
            setErrorMessage(null);
          }}
          className={cn(
            "min-h-[44px] rounded-xl text-sm font-semibold transition-colors",
            mode === "qr"
              ? "bg-slate-900 text-white shadow-sm"
              : "text-slate-700 hover:bg-white/60",
          )}
        >
          Scan QR Pass
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "pin"}
          onClick={() => {
            setMode("pin");
            setErrorMessage(null);
          }}
          className={cn(
            "min-h-[44px] rounded-xl text-sm font-semibold transition-colors",
            mode === "pin"
              ? "bg-slate-900 text-white shadow-sm"
              : "text-slate-700 hover:bg-white/60",
          )}
        >
          Enter 6-Digit PIN
        </button>
      </div>

      {/* Success Card */}
      {successResult && (
        <div
          role="status"
          data-testid="checkin-success-card"
          className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-5 text-emerald-950 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-lg font-extrabold text-emerald-800">
              Verified — Allow Entry
            </p>
            <Badge
              variant="verified"
              className="border-emerald-300 bg-emerald-600 text-white"
            >
              Checked In
            </Badge>
          </div>
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <p>
              <span className="text-emerald-700">Booking Ref:</span>{" "}
              <strong className="font-mono">
                {successResult.bookingReference}
              </strong>
            </p>
            <p>
              <span className="text-emerald-700">Court:</span>{" "}
              <strong>{selectedCourt?.name ?? "Court"}</strong>
            </p>
            <p>
              <span className="text-emerald-700">Slot:</span>{" "}
              <strong className="tabular-nums">
                {successResult.slotDate} · {successResult.startTime}–
                {successResult.endTime} IST
              </strong>
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSuccessResult(null)}
            className="mt-4 border-emerald-400 bg-white text-emerald-900 hover:bg-emerald-100"
          >
            Scan Next Player
          </Button>
        </div>
      )}

      {/* Error Alert Banner */}
      {errorMessage && (
        <div
          role="alert"
          data-testid="checkin-error-banner"
          className="rounded-2xl border border-red-300 bg-red-50 px-4 py-3.5 text-sm font-semibold text-red-800"
        >
          {errorMessage}
        </div>
      )}

      {mode === "qr" ? (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          {/* Camera Viewfinder with Electric Emerald Corner Reticle */}
          <div
            data-testid="qr-camera-viewfinder"
            className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-2xl bg-slate-950"
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover opacity-80"
            />
            {/* Corner Reticle */}
            <div className="pointer-events-none absolute inset-8">
              <div className="absolute left-0 top-0 h-8 w-8 rounded-tl-lg border-l-4 border-t-4 border-emerald-400" />
              <div className="absolute right-0 top-0 h-8 w-8 rounded-tr-lg border-r-4 border-t-4 border-emerald-400" />
              <div className="absolute bottom-0 left-0 h-8 w-8 rounded-bl-lg border-b-4 border-l-4 border-emerald-400" />
              <div className="absolute bottom-0 right-0 h-8 w-8 rounded-br-lg border-b-4 border-r-4 border-emerald-400" />
            </div>

            {cameraStatus !== "active" && (
              <div className="absolute inset-x-6 rounded-xl bg-slate-900/90 px-4 py-3 text-center text-xs text-slate-200">
                {cameraStatus === "idle"
                  ? "Initializing camera viewfinder..."
                  : "Camera unavailable on this device. Paste QR token or switch to 6-Digit PIN."}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (qrInput.trim()) {
                void submitCheckIn({ qrSecret: qrInput.trim() });
              }
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <Input
              aria-label="Scanned QR code payload"
              placeholder="Paste scanned QR token or HMAC..."
              value={qrInput}
              onChange={(e) => {
                setErrorMessage(null);
                setQrInput(e.target.value);
              }}
              className="min-h-[44px] flex-1 border-slate-300 bg-white text-slate-900"
            />
            <Button
              type="submit"
              disabled={!qrInput.trim() || submitting}
              className="min-h-[44px] bg-emerald-600 font-semibold text-white hover:bg-emerald-700"
            >
              {submitting ? "Verifying..." : "Verify QR"}
            </Button>
          </form>
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (pinInput.length === 6) {
                void submitCheckIn({ pin: pinInput });
              }
            }}
            className="space-y-4"
          >
            <div>
              <label
                htmlFor="checkin-pin-input"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                Player 6-Digit Check-In PIN
              </label>
              <Input
                id="checkin-pin-input"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="Enter 6-digit PIN"
                value={pinInput}
                onChange={(e) => {
                  setErrorMessage(null);
                  setPinInput(e.target.value.replace(/\D/g, "").slice(0, 6));
                }}
                className="mt-1.5 min-h-[52px] border-slate-300 bg-slate-50 text-center font-mono text-2xl font-extrabold tracking-[0.35em] tabular-nums text-slate-900"
              />
            </div>

            {/* Large Touch Keypad for Desk Tablets */}
            <div className="grid grid-cols-3 gap-2">
              {KEYPAD_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleKeypadPress(key)}
                  className="min-h-[52px] rounded-xl border border-slate-200 bg-slate-50 text-base font-bold tabular-nums text-slate-900 transition-colors hover:bg-slate-100 active:bg-slate-200"
                >
                  {key === "BACK" ? "⌫" : key === "CLEAR" ? "Clear" : key}
                </button>
              ))}
            </div>

            <Button
              type="submit"
              disabled={pinInput.length !== 6 || submitting}
              className="min-h-[48px] w-full bg-emerald-600 text-base font-semibold text-white hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500"
            >
              {submitting ? "Checking In..." : "Verify & Check In"}
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
