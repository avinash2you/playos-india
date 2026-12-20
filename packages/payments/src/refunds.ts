import { assertPositiveIntegerPaise } from "./interface";
import {
  LedgerValidationError,
  assertBalancedLedgerLines,
  postBalancedLedgerTransaction,
  type LedgerPostingLine,
  type LedgerRepository,
  type PlatformAndVenueLedgerAccounts,
} from "./ledger";

export interface FullRefundCalculationInput {
  basePricePaise: number;
  platformFeePaise: number;
  totalPricePaise: number;
}

export interface FullRefundCalculationResult {
  basePricePaise: number;
  platformFeePaise: number;
  amountRefundedPaise: number;
  retainedFeePaise: 0;
}

/**
 * Computes 100% full refund (100% base court fee + 100% platform fee, zero retained fee)
 * strictly in integer paise.
 */
export function computeFullRefundAmountPaise(
  input: FullRefundCalculationInput,
): FullRefundCalculationResult {
  const basePricePaise = assertPositiveIntegerPaise(input.basePricePaise);
  if (
    !Number.isInteger(input.platformFeePaise) ||
    input.platformFeePaise < 0
  ) {
    throw new LedgerValidationError(
      "platformFeePaise must be a non-negative integer.",
    );
  }
  const totalPricePaise = assertPositiveIntegerPaise(input.totalPricePaise);
  if (basePricePaise + input.platformFeePaise !== totalPricePaise) {
    throw new LedgerValidationError(
      `Corrupt booking amounts: base (${basePricePaise}) + fee (${input.platformFeePaise}) !== total (${totalPricePaise}).`,
    );
  }

  return {
    basePricePaise,
    platformFeePaise: input.platformFeePaise,
    amountRefundedPaise: totalPricePaise,
    retainedFeePaise: 0,
  };
}

/**
 * Builds append-only reversing offset ledger entries for a 100% booking refund:
 * - Debit `venue_payable` (`basePricePaise = totalPricePaise - platformFeePaise`)
 * - Debit `platform_fee_revenue` (`platformFeePaise`, when > 0)
 * - Credit `customer_refund_payable` (`totalPricePaise`)
 */
export function buildFullRefundLedgerLines(options: {
  accounts: PlatformAndVenueLedgerAccounts;
  bookingId: string;
  basePricePaise: number;
  platformFeePaise: number;
  totalPricePaise: number;
  idempotencyPrefix?: string;
  descriptionPrefix?: string;
}): LedgerPostingLine[] {
  const refund = computeFullRefundAmountPaise({
    basePricePaise: options.basePricePaise,
    platformFeePaise: options.platformFeePaise,
    totalPricePaise: options.totalPricePaise,
  });

  const prefix = options.idempotencyPrefix ?? `refund_${options.bookingId}`;
  const label = options.descriptionPrefix ?? `Refund ${options.bookingId}`;

  const lines: LedgerPostingLine[] = [
    {
      accountId: options.accounts.venuePayableAccountId,
      bookingId: options.bookingId,
      entryType: "debit",
      amountPaise: refund.basePricePaise,
      idempotencyKey: `${prefix}:debit:venue_payable`,
      description: `${label} - 100% venue payable reversal`,
    },
  ];

  if (refund.platformFeePaise > 0) {
    lines.push({
      accountId: options.accounts.platformFeeRevenueAccountId,
      bookingId: options.bookingId,
      entryType: "debit",
      amountPaise: refund.platformFeePaise,
      idempotencyKey: `${prefix}:debit:platform_fee_revenue`,
      description: `${label} - 100% platform fee reversal`,
    });
  }

  lines.push({
    accountId: options.accounts.customerRefundPayableAccountId,
    bookingId: options.bookingId,
    entryType: "credit",
    amountPaise: refund.amountRefundedPaise,
    idempotencyKey: `${prefix}:credit:customer_refund_payable`,
    description: `${label} - 100% customer refund payable`,
  });

  assertBalancedLedgerLines(lines);
  return lines;
}

/**
 * Resolves accounts and records balanced 100% full-refund offset entries atomically.
 */
export async function recordFullBookingRefundLedger(options: {
  repo: LedgerRepository;
  bookingId: string;
  venueId: string;
  basePricePaise: number;
  platformFeePaise: number;
  totalPricePaise: number;
  idempotencyPrefix?: string;
  descriptionPrefix?: string;
}): Promise<{
  transactionGroupId: string;
  amountRefundedPaise: number;
  insertedCount: number;
}> {
  const accounts = await options.repo.resolveAccounts(options.venueId);
  const lines = buildFullRefundLedgerLines({
    accounts,
    bookingId: options.bookingId,
    basePricePaise: options.basePricePaise,
    platformFeePaise: options.platformFeePaise,
    totalPricePaise: options.totalPricePaise,
    idempotencyPrefix: options.idempotencyPrefix,
    descriptionPrefix: options.descriptionPrefix,
  });

  const posted = await postBalancedLedgerTransaction({
    repo: options.repo,
    lines,
  });

  return {
    transactionGroupId: posted.transactionGroupId,
    amountRefundedPaise: posted.totalAmountPaise,
    insertedCount: posted.insertedCount,
  };
}
