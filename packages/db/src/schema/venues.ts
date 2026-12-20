import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  geometryPoint4326,
  serviceableLocalities,
  sportsCatalog,
} from "./reference";
import { users } from "./users";

export const venues = pgTable(
  "venues",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    localityId: uuid("locality_id")
      .notNull()
      .references(() => serviceableLocalities.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 150 }).notNull(),
    slug: varchar("slug", { length: 150 }).notNull().unique(),
    address: text("address").notNull(),
    location: geometryPoint4326("location").notNull(),
    upiId: varchar("upi_id", { length: 100 }),
    bankAccountNumber: varchar("bank_account_number", { length: 50 }),
    bankIfsc: varchar("bank_ifsc", { length: 20 }),
    cancellationCutoffMinutes: integer("cancellation_cutoff_minutes"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    locationGistIdx: index("venues_location_gist_idx").using("gist", table.location),
  }),
);

export const courts = pgTable("courts", {
  id: uuid("id").defaultRandom().primaryKey(),
  venueId: uuid("venue_id")
    .notNull()
    .references(() => venues.id, { onDelete: "cascade" }),
  sportId: uuid("sport_id")
    .notNull()
    .references(() => sportsCatalog.id, { onDelete: "restrict" }),
  name: varchar("name", { length: 50 }).notNull(),
  surfaceType: varchar("surface_type", { length: 50 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const pricingRules = pgTable(
  "pricing_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courtId: uuid("court_id")
      .notNull()
      .references(() => courts.id, { onDelete: "cascade" }),
    dayOfWeek: smallint("day_of_week").notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    pricePaise: integer("price_paise").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    positivePriceCheck: check("pricing_rules_price_paise_positive", sql`${table.pricePaise} > 0`),
    dayOfWeekRangeCheck: check(
      "pricing_rules_day_of_week_range",
      sql`${table.dayOfWeek} >= 0 AND ${table.dayOfWeek} <= 6`,
    ),
  }),
);
