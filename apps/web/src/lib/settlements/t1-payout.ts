import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  bookings,
  getDb,
  ledgerAccounts,
  ledgerEntries,
  venues,
  venueSettlements,
  type AnyPlayosDb,
  type DbClient,
} from "@playos/db";
import {
  getPaymentProvider,
  postBalancedLedgerTransaction,
  type PaymentProvider,
} from "@playos/payments";
import { getCurrentIstDateString } from "@/lib/availability/slot-matrix";
import { createDrizzleLedgerRepository } from "@/lib/payments/drizzle-ledger-repo";

export interface VenuePayoutExecutionResult {
  venueId: string;
  venueName: string;
  payoutReference: string;
  amountPaise: number;
  status:
    | "settled"
    | "processing"
    | "failed"
    | "skipped_zero_balance"
    | "skipped_already_settled"
    | "skipped_missing_payout_details";
  settlementId?: string;
  providerPayoutId?: string;
  error?: string;
}

export interface T1SettlementBatchResult {
  settlementDate: string;
  processedVenues: number;
  settledCount: number;
  failedCount: number;
  results: VenuePayoutExecutionResult[];
}

export function buildSettlementPayoutReference(
  settlementDate: string,
  venueId: string,
): string {
  const compactDate = settlementDate.replace(/-/g, "");
  return `SET-${compactDate}-${venueId.slice(0, 8).toUpperCase()}`;
}

/**
 * Computes a venue's unsettled `venue_payable` balance strictly from `ledger_entries`
 * (`SUM(credits) - SUM(debits)`) for bookings with `slotDate < settlementDate` plus all
 * non-booking settlement/adjustment entries.
 */
export async function computeEligibleVenuePayablePaise(
  db: DbClient | AnyPlayosDb,
  venueId: string,
  settlementDate: string,
): Promise<number> {
  const [account] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.venueId, venueId),
        eq(ledgerAccounts.accountType, "venue_payable"),
      ),
    )
    .limit(1);

  if (!account) {
    return 0;
  }

  const [sumRow] = await db
    .select({
      netPaise: sql<number>`COALESCE(SUM(CASE WHEN ${ledgerEntries.entryType} = 'credit' THEN ${ledgerEntries.amountPaise} ELSE -${ledgerEntries.amountPaise} END), 0)`,
    })
    .from(ledgerEntries)
    .leftJoin(bookings, eq(ledgerEntries.bookingId, bookings.id))
    .where(
      and(
        eq(ledgerEntries.accountId, account.id),
        or(
          isNull(ledgerEntries.bookingId),
          lt(bookings.slotDate, settlementDate),
        ),
      ),
    );

  return Number(sumRow?.netPaise ?? 0);
}

/**
 * Executes the idempotent T+1 venue payout batch against `PaymentProvider.createPayout`
 * and posts balanced double-entry settlement rows keyed by `'settle_' + payoutReference`.
 */
export async function runT1SettlementBatch(
  db: DbClient | AnyPlayosDb = getDb(),
  options?: {
    settlementDate?: string;
    paymentProvider?: PaymentProvider;
    venueIds?: readonly string[];
  },
): Promise<T1SettlementBatchResult> {
  const settlementDate = options?.settlementDate ?? getCurrentIstDateString();
  const paymentProvider = options?.paymentProvider ?? getPaymentProvider();

  const venueRows = await db
    .select({
      id: venues.id,
      name: venues.name,
      upiId: venues.upiId,
      bankAccountNumber: venues.bankAccountNumber,
      bankIfsc: venues.bankIfsc,
    })
    .from(venues)
    .where(
      options?.venueIds && options.venueIds.length > 0
        ? and(eq(venues.isActive, true), inArray(venues.id, [...options.venueIds]))
        : eq(venues.isActive, true),
    );

  const results: VenuePayoutExecutionResult[] = [];
  let settledCount = 0;
  let failedCount = 0;

  for (const venue of venueRows) {
    const payoutReference = buildSettlementPayoutReference(
      settlementDate,
      venue.id,
    );

    const [existingSettlement] = await db
      .select({
        id: venueSettlements.id,
        status: venueSettlements.status,
        amountPaise: venueSettlements.amountPaise,
        razorpayxPayoutId: venueSettlements.razorpayxPayoutId,
      })
      .from(venueSettlements)
      .where(eq(venueSettlements.payoutReference, payoutReference))
      .limit(1);

    if (
      existingSettlement &&
      (existingSettlement.status === "settled" ||
        existingSettlement.status === "processing")
    ) {
      results.push({
        venueId: venue.id,
        venueName: venue.name,
        payoutReference,
        amountPaise: existingSettlement.amountPaise,
        status: "skipped_already_settled",
        settlementId: existingSettlement.id,
        providerPayoutId: existingSettlement.razorpayxPayoutId ?? undefined,
      });
      continue;
    }

    const eligibleBalancePaise = await computeEligibleVenuePayablePaise(
      db,
      venue.id,
      settlementDate,
    );

    if (eligibleBalancePaise <= 0) {
      results.push({
        venueId: venue.id,
        venueName: venue.name,
        payoutReference,
        amountPaise: 0,
        status: "skipped_zero_balance",
      });
      continue;
    }

    if (!venue.upiId && !(venue.bankAccountNumber && venue.bankIfsc)) {
      results.push({
        venueId: venue.id,
        venueName: venue.name,
        payoutReference,
        amountPaise: eligibleBalancePaise,
        status: "skipped_missing_payout_details",
      });
      continue;
    }

    const retryFailedReference =
      existingSettlement?.status === "failed"
        ? `${payoutReference}-R${Date.now().toString(36).toUpperCase()}`
        : payoutReference;

    const [insertedSettlement] = await db
      .insert(venueSettlements)
      .values({
        venueId: venue.id,
        payoutReference: retryFailedReference,
        settlementDate,
        amountPaise: eligibleBalancePaise,
        status: "processing",
      })
      .onConflictDoNothing({ target: venueSettlements.payoutReference })
      .returning({ id: venueSettlements.id });

    if (!insertedSettlement) {
      results.push({
        venueId: venue.id,
        venueName: venue.name,
        payoutReference: retryFailedReference,
        amountPaise: eligibleBalancePaise,
        status: "skipped_already_settled",
      });
      continue;
    }

    const settlementId = insertedSettlement.id;

    try {
      const payoutRes = await paymentProvider.createPayout({
        upiId: venue.upiId ?? undefined,
        bankAccountNumber: venue.bankAccountNumber ?? undefined,
        bankIfsc: venue.bankIfsc ?? undefined,
        beneficiaryName: venue.name,
        amountPaise: eligibleBalancePaise,
        currency: "INR",
        referenceId: retryFailedReference,
        narration: `PlayOS T+1 settlement ${settlementDate}`,
      });

      if (payoutRes.status === "failed") {
        await db
          .update(venueSettlements)
          .set({
            status: "failed",
            razorpayxPayoutId: payoutRes.providerPayoutId || null,
          })
          .where(eq(venueSettlements.id, settlementId));

        failedCount += 1;
        results.push({
          venueId: venue.id,
          venueName: venue.name,
          payoutReference: retryFailedReference,
          amountPaise: eligibleBalancePaise,
          status: "failed",
          settlementId,
          providerPayoutId: payoutRes.providerPayoutId || undefined,
          error: "Gateway payout returned failed status.",
        });
        continue;
      }

      const finalStatus =
        payoutRes.status === "processed" ? "settled" : "processing";

      await db.transaction(async (tx) => {
        const ledgerRepo = createDrizzleLedgerRepository(tx);
        const accounts = await ledgerRepo.resolveAccounts(venue.id);

        await postBalancedLedgerTransaction({
          repo: ledgerRepo,
          lines: [
            {
              accountId: accounts.venuePayableAccountId,
              settlementId,
              entryType: "debit",
              amountPaise: eligibleBalancePaise,
              idempotencyKey: `settle_${retryFailedReference}:debit:venue_payable`,
              description: `T+1 payout ${retryFailedReference} - debit venue payable`,
            },
            {
              accountId: accounts.gatewayReceivableAccountId,
              settlementId,
              entryType: "credit",
              amountPaise: eligibleBalancePaise,
              idempotencyKey: `settle_${retryFailedReference}:credit:gateway_receivable`,
              description: `T+1 payout ${retryFailedReference} - credit gateway receivable`,
            },
          ],
        });

        await tx
          .update(venueSettlements)
          .set({
            status: finalStatus,
            razorpayxPayoutId: payoutRes.providerPayoutId,
          })
          .where(eq(venueSettlements.id, settlementId!));
      });

      settledCount += 1;
      results.push({
        venueId: venue.id,
        venueName: venue.name,
        payoutReference: retryFailedReference,
        amountPaise: eligibleBalancePaise,
        status: finalStatus,
        settlementId,
        providerPayoutId: payoutRes.providerPayoutId,
      });
    } catch (error) {
      await db
        .update(venueSettlements)
        .set({ status: "failed" })
        .where(eq(venueSettlements.id, settlementId));

      failedCount += 1;
      results.push({
        venueId: venue.id,
        venueName: venue.name,
        payoutReference: retryFailedReference,
        amountPaise: eligibleBalancePaise,
        status: "failed",
        settlementId,
        error:
          error instanceof Error
            ? error.message
            : "Unknown payout gateway error.",
      });
    }
  }

  return {
    settlementDate,
    processedVenues: venueRows.length,
    settledCount,
    failedCount,
    results,
  };
}
