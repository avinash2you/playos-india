import { z } from "zod";

/**
 * System-level RBAC user roles.
 * Never store dynamic cities, localities, sports, or pricing in static enums.
 */
export const USER_ROLES = [
  "player",
  "venue_owner",
  "venue_staff",
  "admin",
] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

/**
 * Booking lifecycle states.
 */
export const BOOKING_STATUSES = [
  "pending_payment",
  "confirmed",
  "checked_in",
  "cancelled",
  "expired",
] as const;
export const bookingStatusSchema = z.enum(BOOKING_STATUSES);
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

/**
 * Booking acquisition channel for 0% vs. DB-configured marketplace fee attribution.
 */
export const BOOKING_SOURCES = [
  "direct_link",
  "walk_in",
  "marketplace",
] as const;
export const bookingSourceSchema = z.enum(BOOKING_SOURCES);
export type BookingSource = z.infer<typeof bookingSourceSchema>;

/**
 * Attribution source for permanent zero-fee venue regulars.
 */
export const REGULAR_FIRST_SOURCES = ["direct_link", "walk_in"] as const;
export const regularFirstSourceSchema = z.enum(REGULAR_FIRST_SOURCES);
export type RegularFirstSource = z.infer<typeof regularFirstSourceSchema>;

/**
 * Double-entry ledger account types.
 */
export const LEDGER_ACCOUNT_TYPES = [
  "gateway_receivable",
  "venue_payable",
  "platform_fee_revenue",
  "customer_refund_payable",
] as const;
export const ledgerAccountTypeSchema = z.enum(LEDGER_ACCOUNT_TYPES);
export type LedgerAccountType = z.infer<typeof ledgerAccountTypeSchema>;

/**
 * Double-entry ledger entry direction.
 */
export const LEDGER_ENTRY_TYPES = ["debit", "credit"] as const;
export const ledgerEntryTypeSchema = z.enum(LEDGER_ENTRY_TYPES);
export type LedgerEntryType = z.infer<typeof ledgerEntryTypeSchema>;

/**
 * T+1 / T+2 RazorpayX settlement payout statuses.
 */
export const SETTLEMENT_STATUSES = [
  "processing",
  "settled",
  "failed",
] as const;
export const settlementStatusSchema = z.enum(SETTLEMENT_STATUSES);
export type SettlementStatus = z.infer<typeof settlementStatusSchema>;

/**
 * Walk-in offline payment methods.
 */
export const WALK_IN_PAYMENT_METHODS = ["cash", "upi"] as const;
export const walkInPaymentMethodSchema = z.enum(WALK_IN_PAYMENT_METHODS);
export type WalkInPaymentMethod = z.infer<typeof walkInPaymentMethodSchema>;

/**
 * Notification delivery status.
 */
export const NOTIFICATION_STATUSES = [
  "dispatched",
  "delivered",
  "failed",
] as const;
export const notificationStatusSchema = z.enum(NOTIFICATION_STATUSES);
export type NotificationStatus = z.infer<typeof notificationStatusSchema>;
