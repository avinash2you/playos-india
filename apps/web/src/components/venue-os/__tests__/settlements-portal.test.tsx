// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettlementHistoryTable } from "../SettlementHistoryTable";
import { SettlementSummaryCards } from "../SettlementSummaryCards";

describe("SettlementSummaryCards & SettlementHistoryTable", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders all 4 KPI cards with exact tabular INR values formatted via formatInrFromPaise", () => {
    render(
      <SettlementSummaryCards
        ledgerBalancePaise={125_000}
        summary={{
          directLinkRevenuePaise: 450_000,
          marketplaceGrossRevenuePaise: 216_000,
          marketplaceCommissionPaise: 16_000,
          totalRefundsPaise: 70_000,
          totalSettledPaise: 500_000,
        }}
      />,
    );

    expect(screen.getByTestId("kpi-net-payable")).toHaveTextContent("₹1,250.00");
    expect(screen.getByTestId("kpi-direct-revenue")).toHaveTextContent(
      "₹4,500.00",
    );
    expect(screen.getByTestId("kpi-marketplace-revenue")).toHaveTextContent(
      "₹2,160.00",
    );
    expect(screen.getByTestId("kpi-marketplace-commission")).toHaveTextContent(
      "₹160.00",
    );
    expect(screen.getByTestId("kpi-total-refunds")).toHaveTextContent(
      "₹700.00",
    );
  });

  it("renders status badges (Settled, Processing, Failed) and fetches next page on Load More click", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ledgerBalancePaise: 50_000,
          summary: {
            directLinkRevenuePaise: 100_000,
            marketplaceGrossRevenuePaise: 0,
            marketplaceCommissionPaise: 0,
            totalRefundsPaise: 0,
            totalSettledPaise: 100_000,
          },
          settlements: [
            {
              id: "set-1",
              payoutReference: "SET-20261230-1111",
              settlementDate: "2026-12-30",
              amountPaise: 100_000,
              status: "settled",
              razorpayxPayoutId: "pout_1",
              createdAt: "2026-12-30T06:00:00.000Z",
            },
            {
              id: "set-2",
              payoutReference: "SET-20261229-1111",
              settlementDate: "2026-12-29",
              amountPaise: 60_000,
              status: "processing",
              razorpayxPayoutId: "pout_2",
              createdAt: "2026-12-29T06:00:00.000Z",
            },
            {
              id: "set-3",
              payoutReference: "SET-20261228-1111",
              settlementDate: "2026-12-28",
              amountPaise: 40_000,
              status: "failed",
              razorpayxPayoutId: null,
              createdAt: "2026-12-28T06:00:00.000Z",
            },
          ],
          nextCursor: "cursor-page-2",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ledgerBalancePaise: 50_000,
          summary: {
            directLinkRevenuePaise: 100_000,
            marketplaceGrossRevenuePaise: 0,
            marketplaceCommissionPaise: 0,
            totalRefundsPaise: 0,
            totalSettledPaise: 100_000,
          },
          settlements: [
            {
              id: "set-4",
              payoutReference: "SET-20261227-1111",
              settlementDate: "2026-12-27",
              amountPaise: 85_000,
              status: "settled",
              razorpayxPayoutId: "pout_4",
              createdAt: "2026-12-27T06:00:00.000Z",
            },
          ],
          nextCursor: null,
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SettlementHistoryTable
        initialVenues={[
          { id: "venue-1", name: "Finance Arena", slug: "finance-arena" },
        ]}
        showSummaryCards
      />,
    );

    expect(await screen.findByText("SET-20261230-1111")).toBeInTheDocument();
    expect(screen.getByText("Settled")).toBeInTheDocument();
    expect(screen.getByText("Processing")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByTestId("kpi-net-payable")).toHaveTextContent("₹500.00");

    const loadMoreBtn = screen.getByRole("button", { name: "Load More" });
    fireEvent.click(loadMoreBtn);

    await waitFor(() => {
      expect(screen.getByText("SET-20261227-1111")).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: "Load More" }),
    ).not.toBeInTheDocument();
  });
});
