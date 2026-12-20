import { pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export const webhookEvents = pgTable("webhook_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  provider: varchar("provider", { length: 30 }).notNull(),
  eventKey: varchar("event_key", { length: 120 }).notNull().unique(),
  eventType: varchar("event_type", { length: 60 }).notNull(),
  payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
