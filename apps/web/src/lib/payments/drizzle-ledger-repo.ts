import { and, eq, isNull } from "drizzle-orm";
import {
  ledgerAccounts,
  ledgerEntries,
  venueRegulars,
  type AnyPlayosDb,
  type DbClient,
} from "@playos/db";
import type {
  LedgerRepository,
  PersistedLedgerEntry,
  PlatformAndVenueLedgerAccounts,
} from "@playos/payments";
import type { RegularFirstSource } from "@playos/validators";

/**
 * Drizzle PostgreSQL implementation of `LedgerRepository` so `@playos/payments`
 * enforces all accounting invariants without importing `@playos/db`.
 */
export function createDrizzleLedgerRepository(
  db: DbClient | AnyPlayosDb,
): LedgerRepository {
  return {
    async resolveAccounts(
      venueId: string,
    ): Promise<PlatformAndVenueLedgerAccounts> {
      const [platformRows, existingVenueRows] = await Promise.all([
        db
          .select({
            id: ledgerAccounts.id,
            accountType: ledgerAccounts.accountType,
          })
          .from(ledgerAccounts)
          .where(isNull(ledgerAccounts.venueId)),
        db
          .select({ id: ledgerAccounts.id })
          .from(ledgerAccounts)
          .where(
            and(
              eq(ledgerAccounts.venueId, venueId),
              eq(ledgerAccounts.accountType, "venue_payable"),
            ),
          )
          .limit(1),
      ]);

      const byType = new Map(platformRows.map((row) => [row.accountType, row.id]));
      const gatewayReceivableAccountId = byType.get("gateway_receivable");
      const platformFeeRevenueAccountId = byType.get("platform_fee_revenue");
      const customerRefundPayableAccountId = byType.get("customer_refund_payable");

      if (
        !gatewayReceivableAccountId ||
        !platformFeeRevenueAccountId ||
        !customerRefundPayableAccountId
      ) {
        throw new Error(
          "Platform ledger accounts are missing; run prod reference seed first.",
        );
      }

      let venuePayableAccountId = existingVenueRows[0]?.id;
      if (!venuePayableAccountId) {
        const [inserted] = await db
          .insert(ledgerAccounts)
          .values({
            venueId,
            accountType: "venue_payable",
            currency: "INR",
          })
          .onConflictDoNothing()
          .returning({ id: ledgerAccounts.id });

        venuePayableAccountId = inserted?.id;
        if (!venuePayableAccountId) {
          const [retried] = await db
            .select({ id: ledgerAccounts.id })
            .from(ledgerAccounts)
            .where(
              and(
                eq(ledgerAccounts.venueId, venueId),
                eq(ledgerAccounts.accountType, "venue_payable"),
              ),
            )
            .limit(1);
          venuePayableAccountId = retried?.id;
        }
      }

      if (!venuePayableAccountId) {
        throw new Error(
          `Unable to resolve venue_payable ledger account for venue ${venueId}.`,
        );
      }

      return {
        gatewayReceivableAccountId,
        platformFeeRevenueAccountId,
        customerRefundPayableAccountId,
        venuePayableAccountId,
      };
    },

    async insertEntries(entries: readonly PersistedLedgerEntry[]): Promise<void> {
      await db.insert(ledgerEntries).values(
        entries.map((entry) => ({
          id: entry.id,
          transactionGroupId: entry.transactionGroupId,
          accountId: entry.accountId,
          bookingId: entry.bookingId ?? null,
          settlementId: entry.settlementId ?? null,
          entryType: entry.entryType,
          amountPaise: entry.amountPaise,
          idempotencyKey: entry.idempotencyKey,
          description: entry.description,
        })),
      );
    },

    async upsertDirectRegular(options: {
      venueId: string;
      userId: string;
      firstSource: RegularFirstSource;
    }): Promise<void> {
      await db
        .insert(venueRegulars)
        .values({
          venueId: options.venueId,
          userId: options.userId,
          firstSource: options.firstSource,
          isDirectRegular: true,
        })
        .onConflictDoUpdate({
          target: [venueRegulars.venueId, venueRegulars.userId],
          set: {
            isDirectRegular: true,
          },
        });
    },
  };
}
