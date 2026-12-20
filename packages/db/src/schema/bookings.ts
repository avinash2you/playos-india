import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  integer,
  pgTable,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { courts, venues } from "./venues";

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingReference: varchar("booking_reference", { length: 20 })
      .notNull()
      .unique(),
    courtId: uuid("court_id")
      .notNull()
      .references(() => courts.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    slotDate: date("slot_date").notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    basePricePaise: integer("base_price_paise").notNull(),
    platformFeePaise: integer("platform_fee_paise").notNull().default(0),
    totalPricePaise: integer("total_price_paise").notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    bookingSource: varchar("booking_source", { length: 20 }).notNull(),
    razorpayOrderId: varchar("razorpay_order_id", { length: 100 }),
    razorpayPaymentId: varchar("razorpay_payment_id", { length: 100 }),
    checkInPin: varchar("check_in_pin", { length: 6 }),
    qrCodeSecret: varchar("qr_code_secret", { length: 64 }),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    uniqueActiveCourtSlot: uniqueIndex("unique_active_court_slot")
      .on(table.courtId, table.slotDate, table.startTime)
      .where(sql`${table.status} NOT IN ('cancelled', 'expired')`),
    basePriceNonNegative: check(
      "bookings_base_price_paise_nonnegative",
      sql`${table.basePricePaise} >= 0`,
    ),
    platformFeeNonNegative: check(
      "bookings_platform_fee_paise_nonnegative",
      sql`${table.platformFeePaise} >= 0`,
    ),
    totalPriceNonNegative: check(
      "bookings_total_price_paise_nonnegative",
      sql`${table.totalPricePaise} >= 0`,
    ),
  }),
);

export const venueRegulars = pgTable(
  "venue_regulars",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    firstSource: varchar("first_source", { length: 20 }).notNull(),
    isDirectRegular: boolean("is_direct_regular").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    venueUserUnique: unique("venue_regulars_venue_id_user_id_unique").on(
      table.venueId,
      table.userId,
    ),
  }),
);
