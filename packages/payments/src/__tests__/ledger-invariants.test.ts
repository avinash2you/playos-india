import { beforeEach, describe, expect, it } from "vitest";
import {
  computeBookingFeeAttribution,
  postBalancedLedgerTransaction,
  recordConfirmedBookingLedger,
  type LedgerRepository,
  type PersistedLedgerEntry,
} from "../ledger";
import { recordFullBookingRefundLedger } from "../refunds";

class AuditLedgerRepository implements LedgerRepository {
  public readonly entries: PersistedLedgerEntry[] = [];
  public readonly regulars = new Map<
    string,
    {
      venueId: string;
      userId: string;
      firstSource: "direct_link" | "walk_in";
      isDirectRegular: boolean;
    }
  >();

  async resolveAccounts(venueId: string) {
    return {
      gatewayReceivableAccountId: "acct_gateway_receivable",
      platformFeeRevenueAccountId: "acct_platform_fee_revenue",
      customerRefundPayableAccountId: "acct_customer_refund_payable",
      venuePayableAccountId: `acct_venue_payable_${venueId}`,
    };
  }

  async insertEntries(entries: readonly PersistedLedgerEntry[]): Promise<void> {
    for (const candidate of entries) {
      if (
        this.entries.some(
          (existing) => existing.idempotencyKey === candidate.idempotencyKey,
        )
      ) {
        throw new Error(
          `Duplicate idempotency_key rejected: ${candidate.idempotencyKey}`,
        );
      }
    }
    this.entries.push(...entries);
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

  isRegular(venueId: string, userId: string): boolean {
    return this.regulars.get(`${venueId}:${userId}`)?.isDirectRegular === true;
  }

  netBalance(accountId: string): number {
    return this.entries
      .filter((e) => e.accountId === accountId)
      .reduce(
        (acc, e) =>
          acc + (e.entryType === "credit" ? e.amountPaise : -e.amountPaise),
        0,
      );
  }
}

describe("Global Double-Entry Ledger, Regulars & Zero-Fee Refund Invariants", () => {
  let repo: AuditLedgerRepository;
  const venueId = "venue-audit-1";
  const marketplaceBps = 800; // 8.00%

  beforeEach(() => {
    repo = new AuditLedgerRepository();
  });

  it("maintains exact 0 paise variance globally and per-transaction across a full mixed lifecycle", async () => {
    const directRegularUser = "player-direct-regular";
    const marketplaceUser1 = "player-marketplace-1";
    const marketplaceUser2 = "player-marketplace-2";
    const walkInUser = "player-walkin-1";

    // 1) Direct-link booking (₹700, 0 fee) -> marks player as venue_regular
    const b1Fee = computeBookingFeeAttribution({
      bookingSource: "direct_link",
      isDirectRegular: repo.isRegular(venueId, directRegularUser),
      basePricePaise: 70_000,
      marketplaceCommissionBps: marketplaceBps,
    });
    expect(b1Fee.platformFeePaise).toBe(0);

    await recordConfirmedBookingLedger({
      repo,
      bookingId: "booking-1",
      venueId,
      userId: directRegularUser,
      bookingSource: "direct_link",
      totalPricePaise: b1Fee.totalPricePaise,
      platformFeePaise: b1Fee.platformFeePaise,
      idempotencyPrefix: "webhook:evt_1",
    });
    expect(repo.isRegular(venueId, directRegularUser)).toBe(true);

    // 2) Repeat booking by same venue_regular EVEN via "marketplace" MUST incur 0 fee!
    const b2Fee = computeBookingFeeAttribution({
      bookingSource: "marketplace",
      isDirectRegular: repo.isRegular(venueId, directRegularUser),
      basePricePaise: 85_000,
      marketplaceCommissionBps: marketplaceBps,
    });
    expect(b2Fee.platformFeePaise).toBe(0);
    expect(b2Fee.totalPricePaise).toBe(85_000);

    await recordConfirmedBookingLedger({
      repo,
      bookingId: "booking-2",
      venueId,
      userId: directRegularUser,
      bookingSource: "marketplace",
      totalPricePaise: b2Fee.totalPricePaise,
      platformFeePaise: b2Fee.platformFeePaise,
      idempotencyPrefix: "webhook:evt_2",
    });

    // 3) New marketplace player booking (₹1,000 + ₹80 commission = ₹1,080)
    const b3Fee = computeBookingFeeAttribution({
      bookingSource: "marketplace",
      isDirectRegular: repo.isRegular(venueId, marketplaceUser1),
      basePricePaise: 100_000,
      marketplaceCommissionBps: marketplaceBps,
    });
    expect(b3Fee.platformFeePaise).toBe(8_000);
    expect(b3Fee.totalPricePaise).toBe(108_000);

    await recordConfirmedBookingLedger({
      repo,
      bookingId: "booking-3",
      venueId,
      userId: marketplaceUser1,
      bookingSource: "marketplace",
      totalPricePaise: b3Fee.totalPricePaise,
      platformFeePaise: b3Fee.platformFeePaise,
      idempotencyPrefix: "webhook:evt_3",
    });
    expect(repo.isRegular(venueId, marketplaceUser1)).toBe(false);

    // 4) Second new marketplace booking (₹500 + ₹40 commission) that will later receive a 100% full refund
    const b4Fee = computeBookingFeeAttribution({
      bookingSource: "marketplace",
      isDirectRegular: repo.isRegular(venueId, marketplaceUser2),
      basePricePaise: 50_000,
      marketplaceCommissionBps: marketplaceBps,
    });
    expect(b4Fee.platformFeePaise).toBe(4_000);
    expect(b4Fee.totalPricePaise).toBe(54_000);

    await recordConfirmedBookingLedger({
      repo,
      bookingId: "booking-4",
      venueId,
      userId: marketplaceUser2,
      bookingSource: "marketplace",
      totalPricePaise: b4Fee.totalPricePaise,
      platformFeePaise: b4Fee.platformFeePaise,
      idempotencyPrefix: "webhook:evt_4",
    });

    // 5) Offline walk-in booking (₹600, strictly 0 fee) -> marks walk-in player as direct regular
    const b5Fee = computeBookingFeeAttribution({
      bookingSource: "walk_in",
      isDirectRegular: false,
      basePricePaise: 60_000,
      marketplaceCommissionBps: marketplaceBps,
    });
    expect(b5Fee.platformFeePaise).toBe(0);

    await recordConfirmedBookingLedger({
      repo,
      bookingId: "booking-5",
      venueId,
      userId: walkInUser,
      bookingSource: "walk_in",
      totalPricePaise: b5Fee.totalPricePaise,
      platformFeePaise: b5Fee.platformFeePaise,
      idempotencyPrefix: "walkin:booking-5",
    });
    expect(repo.isRegular(venueId, walkInUser)).toBe(true);

    // 6) Duplicate webhook delivery for evt_3 MUST reject without appending entries
    const countBeforeDup = repo.entries.length;
    await expect(
      recordConfirmedBookingLedger({
        repo,
        bookingId: "booking-3",
        venueId,
        userId: marketplaceUser1,
        bookingSource: "marketplace",
        totalPricePaise: b3Fee.totalPricePaise,
        platformFeePaise: b3Fee.platformFeePaise,
        idempotencyPrefix: "webhook:evt_3",
      }),
    ).rejects.toThrow(/Duplicate idempotency_key/);
    expect(repo.entries.length).toBe(countBeforeDup);

    // 7) 100% Full Refund on booking-4 (returns full ₹540 including ₹40 fee — 0 retained fee!)
    const refundRes = await recordFullBookingRefundLedger({
      repo,
      bookingId: "booking-4",
      venueId,
      basePricePaise: b4Fee.basePricePaise,
      platformFeePaise: b4Fee.platformFeePaise,
      totalPricePaise: b4Fee.totalPricePaise,
    });
    expect(refundRes.amountRefundedPaise).toBe(54_000);

    // Net retained fee across platform_fee_revenue must equal ONLY booking-3's ₹80 (booking-4's ₹40 fully reversed)
    expect(repo.netBalance("acct_platform_fee_revenue")).toBe(8_000);
    // Customer refund payable must equal exact 100% refund of ₹540
    expect(repo.netBalance("acct_customer_refund_payable")).toBe(54_000);

    // 8) T+1 settlement sweep of net venue_payable (70_000 + 85_000 + 100_000 + 60_000 = 315_000)
    const accounts = await repo.resolveAccounts(venueId);
    const unsettledVenuePaise = repo.netBalance(accounts.venuePayableAccountId);
    expect(unsettledVenuePaise).toBe(315_000);

    await postBalancedLedgerTransaction({
      repo,
      lines: [
        {
          accountId: accounts.venuePayableAccountId,
          settlementId: "settle-1",
          entryType: "debit",
          amountPaise: unsettledVenuePaise,
          idempotencyKey: "settle_SET1:debit:venue_payable",
          description: "T+1 settlement sweep",
        },
        {
          accountId: accounts.gatewayReceivableAccountId,
          settlementId: "settle-1",
          entryType: "credit",
          amountPaise: unsettledVenuePaise,
          idempotencyKey: "settle_SET1:credit:gateway_receivable",
          description: "T+1 settlement cash outflow",
        },
      ],
    });
    expect(repo.netBalance(accounts.venuePayableAccountId)).toBe(0);

    // --- GLOBAL INVARIANT AUDIT ---
    // A) Zero non-integer or <= 0 amounts anywhere
    for (const entry of repo.entries) {
      expect(Number.isSafeInteger(entry.amountPaise)).toBe(true);
      expect(entry.amountPaise).toBeGreaterThan(0);
    }

    // B) Every individual transaction_group_id has exact 0 paise variance
    const byGroup = new Map<string, PersistedLedgerEntry[]>();
    for (const entry of repo.entries) {
      const group = byGroup.get(entry.transactionGroupId) ?? [];
      group.push(entry);
      byGroup.set(entry.transactionGroupId, group);
    }

    for (const [, groupEntries] of byGroup) {
      const debits = groupEntries
        .filter((e) => e.entryType === "debit")
        .reduce((sum, e) => sum + e.amountPaise, 0);
      const credits = groupEntries
        .filter((e) => e.entryType === "credit")
        .reduce((sum, e) => sum + e.amountPaise, 0);
      expect(debits - credits).toBe(0);
    }

    // C) Global SUM(debit_paise) - SUM(credit_paise) === 0 across entire ledger
    const globalDebits = repo.entries
      .filter((e) => e.entryType === "debit")
      .reduce((sum, e) => sum + e.amountPaise, 0);
    const globalCredits = repo.entries
      .filter((e) => e.entryType === "credit")
      .reduce((sum, e) => sum + e.amountPaise, 0);
    expect(globalDebits - globalCredits).toBe(0);
  });
});
