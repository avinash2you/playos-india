import { pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { bookings } from "./bookings";

export const notificationLogs = pgTable("notification_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id")
    .notNull()
    .references(() => bookings.id, { onDelete: "cascade" }),
  recipientPhone: varchar("recipient_phone", { length: 15 }).notNull(),
  channel: varchar("channel", { length: 20 }).notNull().default("whatsapp"),
  templateName: varchar("template_name", { length: 50 }).notNull(),
  externalMessageId: varchar("external_message_id", { length: 100 }),
  status: varchar("status", { length: 20 }).notNull().default("dispatched"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
