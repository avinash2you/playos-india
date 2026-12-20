import { sql } from "drizzle-orm";
import {
  check,
  date,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { bookings } from "./bookings";
import { venues } from "./venues";

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id").references(() => venues.id, { onDelete: "restrict" }),
    accountType: varchar("account_type", { length: 32 }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("INR"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    venueAccountTypeUnique: unique("ledger_accounts_venue_id_account_type_unique")
      .on(table.venueId, table.accountType)
      .nullsNotDistinct(),
  }),
);

export const venueSettlements = pgTable(
  "venue_settlements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "restrict" }),
    payoutReference: varchar("payout_reference", { length: 100 })
      .notNull()
      .unique(),
    settlementDate: date("settlement_date").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    razorpayxPayoutId: varchar("razorpayx_payout_id", { length: 100 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    amountPositiveCheck: check(
      "venue_settlements_amount_paise_positive",
      sql`${table.amountPaise} > 0`,
    ),
  }),
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    transactionGroupId: uuid("transaction_group_id").notNull(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: "restrict" }),
    bookingId: uuid("booking_id").references(() => bookings.id, {
      onDelete: "restrict",
    }),
    settlementId: uuid("settlement_id").references(() => venueSettlements.id, {
      onDelete: "restrict",
    }),
    entryType: varchar("entry_type", { length: 10 }).notNull(),
    amountPaise: integer("amount_paise").notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 120 })
      .notNull()
      .unique(),
    description: text("description").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    amountPositiveCheck: check(
      "ledger_entries_amount_paise_positive",
      sql`${table.amountPaise} > 0`,
    ),
  }),
);
