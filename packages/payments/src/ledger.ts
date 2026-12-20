import crypto from "node:crypto";
import type { BookingSource, RegularFirstSource } from "@playos/validators";
import { assertPositiveIntegerPaise } from "./interface";

export class LedgerValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerValidationError";
  }
}

export interface LedgerPostingLine {
  accountId: string;
  bookingId?: string | null;
  settlementId?: string | null;
  entryType: "debit" | "credit";
  amountPaise: number;
  idempotencyKey: string;
  description: string;
}

export interface PersistedLedgerEntry extends LedgerPostingLine {
  id: string;
  transactionGroupId: string;
}

export interface PlatformAndVenueLedgerAccounts {
  gatewayReceivableAccountId: string;
  platformFeeRevenueAccountId: string;
  customerRefundPayableAccountId: string;
  venuePayableAccountId: string;
}

/**
 * Persistence contract injected by `apps/web` (`@playos/db` Drizzle implementation)
 * so `packages/payments` stays 100% decoupled from database drivers and schemas.
 */
export interface LedgerRepository {
  resolveAccounts(venueId: string): Promise<PlatformAndVenueLedgerAccounts>;
  insertEntries(entries: readonly PersistedLedgerEntry[]): Promise<void>;
  upsertDirectRegular(options: {
    venueId: string;
    userId: string;
    firstSource: RegularFirstSource;
  }): Promise<void>;
}

/**
 * Validates balanced double-entry accounting invariants strictly before executing any SQL:
 * - At least two lines (debit + credit)
 * - Every amount is a strictly positive safe integer (> 0 paise)
 * - SUM(debit_paise) === SUM(credit_paise)
 */
export function assertBalancedLedgerLines(
  lines: readonly LedgerPostingLine[],
): { totalDebitPaise: number; totalCreditPaise: number } {
  if (lines.length < 2) {
    throw new LedgerValidationError(
      "A double-entry ledger transaction requires at least one debit and one credit line.",
    );
  }

  let totalDebitPaise = 0;
  let totalCreditPaise = 0;

  for (const line of lines) {
    let validAmount: number;
    try {
      validAmount = assertPositiveIntegerPaise(line.amountPaise);
    } catch {
      throw new LedgerValidationError(
        `Ledger entry "${line.idempotencyKey}" must have a strictly positive integer amountPaise (> 0); received ${line.amountPaise}.`,
      );
    }

    if (!line.idempotencyKey.trim()) {
      throw new LedgerValidationError(
        "Ledger entry idempotencyKey cannot be empty.",
      );
    }

    if (line.entryType === "debit") {
      totalDebitPaise += validAmount;
    } else if (line.entryType === "credit") {
      totalCreditPaise += validAmount;
    } else {
      throw new LedgerValidationError(
        `Unsupported ledger entryType: "${String(line.entryType)}".`,
      );
    }
  }

  if (totalDebitPaise !== totalCreditPaise) {
    throw new LedgerValidationError(
      `Unbalanced double-entry ledger group: SUM(debit)=${totalDebitPaise} !== SUM(credit)=${totalCreditPaise}.`,
    );
  }

  return { totalDebitPaise, totalCreditPaise };
}

/**
 * Validates and appends an immutable balanced double-entry ledger group via `repo`.
 * Throws `LedgerValidationError` BEFORE calling `repo.insertEntries`.
 */
export async function postBalancedLedgerTransaction(options: {
  repo: LedgerRepository;
  transactionGroupId?: string;
  lines: readonly LedgerPostingLine[];
}): Promise<{
  transactionGroupId: string;
  totalAmountPaise: number;
  insertedCount: number;
}> {
  const { totalDebitPaise } = assertBalancedLedgerLines(options.lines);
  const transactionGroupId = options.transactionGroupId ?? crypto.randomUUID();

  const entries: PersistedLedgerEntry[] = options.lines.map((line) => ({
    ...line,
    id: crypto.randomUUID(),
    transactionGroupId,
    bookingId: line.bookingId ?? null,
    settlementId: line.settlementId ?? null,
  }));

  await options.repo.insertEntries(entries);

  return {
    transactionGroupId,
    totalAmountPaise: totalDebitPaise,
    insertedCount: entries.length,
  };
}

/**
 * Computes exact integer-paise platform commission attribution honoring
 * permanent 0%-commission rules for direct links, walk-ins, and `venue_regulars`.
 */
export function computeBookingFeeAttribution(options: {
  bookingSource: BookingSource;
  isDirectRegular: boolean;
  basePricePaise: number;
  marketplaceCommissionBps: number;
}): {
  basePricePaise: number;
  platformFeePaise: number;
  totalPricePaise: number;
} {
  const basePricePaise = assertPositiveIntegerPaise(options.basePricePaise);
  if (
    !Number.isInteger(options.marketplaceCommissionBps) ||
    options.marketplaceCommissionBps < 0
  ) {
    throw new LedgerValidationError(
      "marketplaceCommissionBps must be a non-negative integer.",
    );
  }

  const isZeroCommission =
    options.bookingSource === "direct_link" ||
    options.bookingSource === "walk_in" ||
    options.isDirectRegular;

  const platformFeePaise = isZeroCommission
    ? 0
    : Math.round((basePricePaise * options.marketplaceCommissionBps) / 10_000);

  return {
    basePricePaise,
    platformFeePaise,
    totalPricePaise: basePricePaise + platformFeePaise,
  };
}

/**
 * Builds the canonical balanced double-entry ledger lines for a confirmed booking:
 * - Debit `gateway_receivable` (`totalPricePaise`)
 * - Credit `venue_payable` (`totalPricePaise - platformFeePaise`)
 * - Credit `platform_fee_revenue` (`platformFeePaise`, when > 0)
 */
export function buildConfirmedBookingLedgerLines(options: {
  accounts: PlatformAndVenueLedgerAccounts;
  bookingId: string;
  totalPricePaise: number;
  platformFeePaise: number;
  idempotencyPrefix: string;
  descriptionPrefix?: string;
}): LedgerPostingLine[] {
  const totalPricePaise = assertPositiveIntegerPaise(options.totalPricePaise);
  if (
    !Number.isInteger(options.platformFeePaise) ||
    options.platformFeePaise < 0 ||
    options.platformFeePaise >= totalPricePaise
  ) {
    throw new LedgerValidationError(
      `Invalid platformFeePaise=${options.platformFeePaise} for totalPricePaise=${totalPricePaise}.`,
    );
  }

  const venueNetPaise = totalPricePaise - options.platformFeePaise;
  const label = options.descriptionPrefix ?? `Booking ${options.bookingId}`;

  const lines: LedgerPostingLine[] = [
    {
      accountId: options.accounts.gatewayReceivableAccountId,
      bookingId: options.bookingId,
      entryType: "debit",
      amountPaise: totalPricePaise,
      idempotencyKey: `${options.idempotencyPrefix}:debit:gateway_receivable`,
      description: `${label} - gateway capture receivable`,
    },
    {
      accountId: options.accounts.venuePayableAccountId,
      bookingId: options.bookingId,
      entryType: "credit",
      amountPaise: venueNetPaise,
      idempotencyKey: `${options.idempotencyPrefix}:credit:venue_payable`,
      description: `${label} - venue payable credit`,
    },
  ];

  if (options.platformFeePaise > 0) {
    lines.push({
      accountId: options.accounts.platformFeeRevenueAccountId,
      bookingId: options.bookingId,
      entryType: "credit",
      amountPaise: options.platformFeePaise,
      idempotencyKey: `${options.idempotencyPrefix}:credit:platform_fee_revenue`,
      description: `${label} - marketplace platform fee`,
    });
  }

  assertBalancedLedgerLines(lines);
  return lines;
}

/**
 * Records double-entry ledger lines and permanently marks `venue_regulars`
 * (`is_direct_regular = true`) whenever `bookingSource IN ('direct_link', 'walk_in')`.
 */
export async function recordConfirmedBookingLedger(options: {
  repo: LedgerRepository;
  bookingId: string;
  venueId: string;
  userId: string;
  bookingSource: BookingSource;
  totalPricePaise: number;
  platformFeePaise: number;
  idempotencyPrefix: string;
  descriptionPrefix?: string;
}): Promise<{
  transactionGroupId: string;
  totalAmountPaise: number;
}> {
  const accounts = await options.repo.resolveAccounts(options.venueId);
  const lines = buildConfirmedBookingLedgerLines({
    accounts,
    bookingId: options.bookingId,
    totalPricePaise: options.totalPricePaise,
    platformFeePaise: options.platformFeePaise,
    idempotencyPrefix: options.idempotencyPrefix,
    descriptionPrefix: options.descriptionPrefix,
  });

  const posted = await postBalancedLedgerTransaction({
    repo: options.repo,
    lines,
  });

  if (
    options.bookingSource === "direct_link" ||
    options.bookingSource === "walk_in"
  ) {
    await options.repo.upsertDirectRegular({
      venueId: options.venueId,
      userId: options.userId,
      firstSource: options.bookingSource,
    });
  }

  return {
    transactionGroupId: posted.transactionGroupId,
    totalAmountPaise: posted.totalAmountPaise,
  };
}
