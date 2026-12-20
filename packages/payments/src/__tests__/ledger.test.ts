import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LedgerValidationError,
  assertBalancedLedgerLines,
  computeBookingFeeAttribution,
  postBalancedLedgerTransaction,
  recordConfirmedBookingLedger,
  type LedgerRepository,
  type PersistedLedgerEntry,
} from "../ledger";

class InMemoryLedgerRepository implements LedgerRepository {
  public readonly entries: PersistedLedgerEntry[] = [];
  public readonly regulars = new Map<
    string,
    { venueId: string; userId: string; firstSource: string; isDirectRegular: boolean }
  >();
  public readonly insertSpy = vi.fn();

  async resolveAccounts(venueId: string) {
    return {
      gatewayReceivableAccountId: "acct_gateway_receivable",
      platformFeeRevenueAccountId: "acct_platform_fee_revenue",
      customerRefundPayableAccountId: "acct_customer_refund_payable",
      venuePayableAccountId: `acct_venue_${venueId}`,
    };
  }

  async insertEntries(entries: readonly PersistedLedgerEntry[]): Promise<void> {
    this.insertSpy(entries);
    for (const entry of entries) {
      if (this.entries.some((e) => e.idempotencyKey === entry.idempotencyKey)) {
        throw new Error(`Duplicate idempotencyKey: ${entry.idempotencyKey}`);
      }
      this.entries.push(entry);
    }
  }

  async upsertDirectRegular(options: {
    venueId: string;
    userId: string;
    firstSource: "direct_link" | "walk_in";
  }): Promise<void> {
    const key = `${options.venueId}:${options.userId}`;
    const existing = this.regulars.get(key);
    this.regulars.set(key, {
      venueId: options.venueId,
      userId: options.userId,
      firstSource: existing?.firstSource ?? options.firstSource,
      isDirectRegular: true,
    });
  }
}

describe("Append-only double-entry ledger engine & venue_regulars attribution", () => {
  let repo: InMemoryLedgerRepository;
  const venueId = "venue-1";

  beforeEach(() => {
    repo = new InMemoryLedgerRepository();
  });

  it("throws LedgerValidationError on unbalanced debits/credits or non-positive amounts before any persistence call", async () => {
    expect(() =>
      assertBalancedLedgerLines([
        {
          accountId: "acct_gateway",
          entryType: "debit",
          amountPaise: 50_000,
          idempotencyKey: "k1",
          description: "Debit",
        },
        {
          accountId: "acct_venue",
          entryType: "credit",
          amountPaise: 49_999,
          idempotencyKey: "k2",
          description: "Mismatch",
        },
      ]),
    ).toThrow(LedgerValidationError);

    await expect(
      postBalancedLedgerTransaction({
        repo,
        lines: [
          {
            accountId: "acct_gateway",
            entryType: "debit",
            amountPaise: 0,
            idempotencyKey: "k-zero-1",
            description: "Zero",
          },
          {
            accountId: "acct_venue",
            entryType: "credit",
            amountPaise: 0,
            idempotencyKey: "k-zero-2",
            description: "Zero",
          },
        ],
      }),
    ).rejects.toThrow(LedgerValidationError);

    await expect(
      postBalancedLedgerTransaction({
        repo,
        lines: [
          {
            accountId: "acct_gateway",
            entryType: "debit",
            amountPaise: 450.5,
            idempotencyKey: "k-float-1",
            description: "Float",
          },
          {
            accountId: "acct_venue",
            entryType: "credit",
            amountPaise: 450.5,
            idempotencyKey: "k-float-2",
            description: "Float",
          },
        ],
      }),
    ).rejects.toThrow(LedgerValidationError);

    expect(repo.insertSpy).not.toHaveBeenCalled();
    expect(repo.entries).toHaveLength(0);
  });

  it("posts balanced online booking entries (direct 0% and marketplace 8%) and locks permanent 0% fee for regulars", async () => {
    // 1. Direct link booking (₹450 -> 45000 paise, 0% fee)
    await recordConfirmedBookingLedger({
      repo,
      bookingId: "bk-direct-1",
      venueId,
      userId: "user-direct",
      bookingSource: "direct_link",
      totalPricePaise: 45_000,
      platformFeePaise: 0,
      idempotencyPrefix: "rzp_pay_dir_1",
    });

    const regular = repo.regulars.get(`${venueId}:user-direct`);
    expect(regular?.isDirectRegular).toBe(true);
    expect(regular?.firstSource).toBe("direct_link");

    // 2. Subsequent booking by same regular even via marketplace computes strictly 0 platform fee
    const repeatFee = computeBookingFeeAttribution({
      bookingSource: "marketplace",
      isDirectRegular: Boolean(regular?.isDirectRegular),
      basePricePaise: 50_000,
      marketplaceCommissionBps: 800,
    });
    expect(repeatFee).toEqual({
      basePricePaise: 50_000,
      platformFeePaise: 0,
      totalPricePaise: 50_000,
    });

    // 3. Walk-in booking also marks user as is_direct_regular = true permanently
    await recordConfirmedBookingLedger({
      repo,
      bookingId: "bk-walkin-1",
      venueId,
      userId: "user-walkin",
      bookingSource: "walk_in",
      totalPricePaise: 60_000,
      platformFeePaise: 0,
      idempotencyPrefix: "walkin_1",
    });
    expect(repo.regulars.get(`${venueId}:user-walkin`)?.isDirectRegular).toBe(true);

    // 4. Net-new marketplace booking charges DB bps (800 = 8% -> 4000 paise)
    const netNewFee = computeBookingFeeAttribution({
      bookingSource: "marketplace",
      isDirectRegular: false,
      basePricePaise: 50_000,
      marketplaceCommissionBps: 800,
    });
    expect(netNewFee).toEqual({
      basePricePaise: 50_000,
      platformFeePaise: 4_000,
      totalPricePaise: 54_000,
    });

    await recordConfirmedBookingLedger({
      repo,
      bookingId: "bk-market-1",
      venueId,
      userId: "user-market",
      bookingSource: "marketplace",
      totalPricePaise: 54_000,
      platformFeePaise: 4_000,
      idempotencyPrefix: "rzp_pay_mkt_1",
    });
    expect(repo.regulars.get(`${venueId}:user-market`)).toBeUndefined();

    // Assert global SUM(debit) === SUM(credit) across all entries
    const debitSum = repo.entries
      .filter((e) => e.entryType === "debit")
      .reduce((acc, e) => acc + e.amountPaise, 0);
    const creditSum = repo.entries
      .filter((e) => e.entryType === "credit")
      .reduce((acc, e) => acc + e.amountPaise, 0);

    expect(debitSum).toBe(159_000);
    expect(creditSum).toBe(159_000);
  });
});
