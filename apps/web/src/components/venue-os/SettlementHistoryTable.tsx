"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, formatInrFromPaise } from "@playos/ui";
import { apiErrorEnvelopeSchema } from "@playos/validators";
import {
  SettlementSummaryCards,
  type SettlementSummaryDTO,
} from "./SettlementSummaryCards";

export interface SettlementRowDTO {
  id: string;
  payoutReference: string;
  settlementDate: string;
  amountPaise: number;
  status: "settled" | "processing" | "failed" | string;
  razorpayxPayoutId: string | null;
  createdAt: string;
}

export interface SettlementVenueOption {
  id: string;
  name: string;
  slug: string;
}

export interface SettlementHistoryTableProps {
  initialVenues?: readonly SettlementVenueOption[];
  showSummaryCards?: boolean;
  /** Controlled mode props (optional for unit tests). */
  settlements?: readonly SettlementRowDTO[];
  nextCursor?: string | null;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}

const EMPTY_SUMMARY: SettlementSummaryDTO = {
  directLinkRevenuePaise: 0,
  marketplaceGrossRevenuePaise: 0,
  marketplaceCommissionPaise: 0,
  totalRefundsPaise: 0,
  totalSettledPaise: 0,
};

function resolveSettlementBadge(status: string): {
  label: string;
  variant: "verified" | "held" | "destructive" | "secondary";
  className: string;
} {
  switch (status) {
    case "settled":
      return {
        label: "Settled",
        variant: "verified",
        className: "border-emerald-200 bg-emerald-50 text-emerald-800",
      };
    case "processing":
      return {
        label: "Processing",
        variant: "held",
        className: "border-amber-200 bg-amber-50 text-amber-800",
      };
    case "failed":
      return {
        label: "Failed",
        variant: "destructive",
        className: "border-red-200 bg-red-50 text-red-700",
      };
    default:
      return {
        label: status,
        variant: "secondary",
        className: "",
      };
  }
}

export function SettlementHistoryTable({
  initialVenues,
  showSummaryCards = false,
  settlements: controlledSettlements,
  nextCursor: controlledNextCursor,
  loadingMore: controlledLoadingMore = false,
  onLoadMore,
}: SettlementHistoryTableProps) {
  const isControlled = controlledSettlements !== undefined;

  const [venues, setVenues] = useState<SettlementVenueOption[]>(() =>
    initialVenues ? [...initialVenues] : [],
  );
  const [selectedVenueId, setSelectedVenueId] = useState<string>(
    initialVenues?.[0]?.id ?? "",
  );
  const [ledgerBalancePaise, setLedgerBalancePaise] = useState(0);
  const [summary, setSummary] = useState<SettlementSummaryDTO>(EMPTY_SUMMARY);
  const [rows, setRows] = useState<SettlementRowDTO[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(!isControlled);
  const [loadingNext, setLoadingNext] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isControlled || (initialVenues && initialVenues.length > 0)) {
      return;
    }
    let active = true;
    async function loadVenues() {
      try {
        const res = await fetch("/api/venue-os/venues");
        if (!res.ok || !active) {
          return;
        }
        const body = (await res.json()) as { venues?: SettlementVenueOption[] };
        const list = body.venues ?? [];
        if (active) {
          setVenues(list);
          if (list[0]?.id) {
            setSelectedVenueId(list[0].id);
          }
        }
      } catch {
        // Ignored; error rendered if settlement fetch cannot proceed.
      }
    }
    void loadVenues();
    return () => {
      active = false;
    };
  }, [initialVenues, isControlled]);

  const fetchSettlementsPage = useCallback(
    async (venueId: string, pageCursor: string | null) => {
      if (!venueId) {
        setLoading(false);
        return;
      }

      if (pageCursor) {
        setLoadingNext(true);
      } else {
        setLoading(true);
      }
      setErrorMessage(null);

      try {
        const params = new URLSearchParams({ limit: "20" });
        if (pageCursor) {
          params.set("cursor", pageCursor);
        }

        const res = await fetch(
          `/api/venue-os/venues/${encodeURIComponent(venueId)}/settlements?${params.toString()}`,
        );
        const body = (await res.json()) as {
          ledgerBalancePaise?: number;
          summary?: SettlementSummaryDTO;
          settlements?: SettlementRowDTO[];
          nextCursor?: string | null;
          error?: unknown;
        };

        if (!res.ok) {
          const parsedErr = apiErrorEnvelopeSchema.safeParse(body);
          setErrorMessage(
            parsedErr.success
              ? parsedErr.data.error.message
              : "Unable to load settlement history.",
          );
          return;
        }

        if (typeof body.ledgerBalancePaise === "number") {
          setLedgerBalancePaise(body.ledgerBalancePaise);
        }
        if (body.summary) {
          setSummary(body.summary);
        }
        const nextItems = body.settlements ?? [];
        setRows((prev) => (pageCursor ? [...prev, ...nextItems] : nextItems));
        setCursor(body.nextCursor ?? null);
      } catch {
        setErrorMessage("Network error loading settlements. Please retry.");
      } finally {
        setLoading(false);
        setLoadingNext(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (isControlled) {
      return;
    }
    if (!selectedVenueId) {
      setLoading(false);
      return;
    }
    void fetchSettlementsPage(selectedVenueId, null);
  }, [fetchSettlementsPage, isControlled, selectedVenueId]);

  const activeRows = isControlled ? controlledSettlements : rows;
  const activeCursor = isControlled ? (controlledNextCursor ?? null) : cursor;
  const activeLoadingMore = isControlled ? controlledLoadingMore : loadingNext;

  return (
    <div className="space-y-6">
      {!isControlled && venues.length > 1 && (
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4">
          <label
            htmlFor="settlement-venue-select"
            className="text-xs font-semibold uppercase tracking-wide text-slate-500"
          >
            Selected Venue
          </label>
          <select
            id="settlement-venue-select"
            value={selectedVenueId}
            onChange={(e) => setSelectedVenueId(e.target.value)}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
          >
            {venues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {showSummaryCards && (
        <SettlementSummaryCards
          ledgerBalancePaise={ledgerBalancePaise}
          summary={summary}
          loading={loading}
        />
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {errorMessage}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-bold text-slate-900">
            T+1 Payout History
          </h2>
          <p className="text-xs text-slate-500">
            Direct bank/UPI settlements generated from append-only ledger totals.
          </p>
        </div>

        {loading && activeRows.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Loading settlement ledger...
          </div>
        ) : activeRows.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No settlements have been initiated yet for this venue.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Settlement Date</th>
                  <th className="px-5 py-3">Payout Reference</th>
                  <th className="px-5 py-3">Gateway ID</th>
                  <th className="px-5 py-3 text-right">Amount</th>
                  <th className="px-5 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeRows.map((row) => {
                  const badge = resolveSettlementBadge(row.status);
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-5 py-3.5 font-medium tabular-nums text-slate-700">
                        {row.settlementDate}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs font-semibold text-slate-900">
                        {row.payoutReference}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs text-slate-500">
                        {row.razorpayxPayoutId ?? "Pending"}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right font-bold tabular-nums text-slate-900">
                        {formatInrFromPaise(row.amountPaise)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right">
                        <Badge variant={badge.variant} className={badge.className}>
                          {badge.label}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {activeCursor && (
          <div className="flex justify-center border-t border-slate-100 p-4">
            <Button
              type="button"
              variant="outline"
              disabled={activeLoadingMore}
              onClick={() => {
                if (isControlled) {
                  onLoadMore?.();
                  return;
                }
                void fetchSettlementsPage(selectedVenueId, activeCursor);
              }}
              className="min-h-[44px]"
            >
              {activeLoadingMore ? "Loading..." : "Load More"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
