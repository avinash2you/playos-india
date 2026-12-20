"use client";

import React from "react";
import { Card, CardContent, CardHeader, CardTitle, formatInrFromPaise } from "@playos/ui";

export interface SettlementSummaryDTO {
  directLinkRevenuePaise: number;
  marketplaceGrossRevenuePaise: number;
  marketplaceCommissionPaise: number;
  totalRefundsPaise: number;
  totalSettledPaise: number;
}

export interface SettlementSummaryCardsProps {
  ledgerBalancePaise: number;
  summary: SettlementSummaryDTO;
  loading?: boolean;
}

export function SettlementSummaryCards({
  ledgerBalancePaise,
  summary,
  loading = false,
}: SettlementSummaryCardsProps) {
  const placeholder = "—";

  return (
    <div
      data-testid="settlement-kpi-grid"
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
    >
      <Card className="border-slate-200 bg-white">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Net Payable Balance
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p
            data-testid="kpi-net-payable"
            className="text-2xl font-bold tabular-nums text-emerald-700"
          >
            {loading ? placeholder : formatInrFromPaise(ledgerBalancePaise)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Scheduled for next T+1 payout batch
          </p>
        </CardContent>
      </Card>

      <Card className="border-slate-200 bg-white">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            0% Direct-Link Revenue
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p
            data-testid="kpi-direct-revenue"
            className="text-2xl font-bold tabular-nums text-slate-900"
          >
            {loading
              ? placeholder
              : formatInrFromPaise(summary.directLinkRevenuePaise)}
          </p>
          <p className="mt-1 text-xs font-medium text-emerald-700">
            ₹0.00 commission kept by PlayOS
          </p>
        </CardContent>
      </Card>

      <Card className="border-slate-200 bg-white">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Marketplace Revenue &amp; Commission
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p
            data-testid="kpi-marketplace-revenue"
            className="text-2xl font-bold tabular-nums text-slate-900"
          >
            {loading
              ? placeholder
              : formatInrFromPaise(summary.marketplaceGrossRevenuePaise)}
          </p>
          <p
            data-testid="kpi-marketplace-commission"
            className="mt-1 text-xs tabular-nums text-slate-500"
          >
            Commission:{" "}
            {loading
              ? placeholder
              : formatInrFromPaise(summary.marketplaceCommissionPaise)}
          </p>
        </CardContent>
      </Card>

      <Card className="border-slate-200 bg-white">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Total Refunds
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p
            data-testid="kpi-total-refunds"
            className="text-2xl font-bold tabular-nums text-slate-900"
          >
            {loading
              ? placeholder
              : formatInrFromPaise(summary.totalRefundsPaise)}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500">
            Total Settled:{" "}
            {loading
              ? placeholder
              : formatInrFromPaise(summary.totalSettledPaise)}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
