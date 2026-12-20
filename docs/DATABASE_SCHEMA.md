# PlayOS India — Database Schema Specification (`docs/DATABASE_SCHEMA.md`)

PostgreSQL 16 + PostGIS managed via Drizzle ORM (`packages/db`). Strictly separated into **Dev DB** (`APP_ENV=development`) and **Prod DB** (`APP_ENV=production`).

## 1. Critical Database Invariants

1. **Mathematical Prevention of Double-Booking**:
   ```sql
   CREATE UNIQUE INDEX unique_active_court_slot
   ON bookings (court_id, slot_date, start_time)
   WHERE status NOT IN ('cancelled', 'expired');
   ```
   Protects `pending_payment`, `confirmed`, and `checked_in` rows per `(court_id, slot_date, start_time)`.
2. **Append-Only Double-Entry Ledger**:
   - Database trigger/role rules reject all `UPDATE` and `DELETE` on `ledger_entries`.
   - Every monetary event posts balanced debits and credits under a shared `transaction_group_id` where `SUM(debit_paise) == SUM(credit_paise)`.
   - `CHECK (amount_paise > 0)` and `UNIQUE (idempotency_key)` enforced at DB level.
3. **Permanent Direct-Link & Walk-In Attribution**:
   - `venue_regulars (venue_id, user_id)` with `is_direct_regular = true` guarantees **0% platform commission** on all future bookings at that venue.
4. **Zero Hardcoded Dynamic Data**:
   - Cities, serviceable localities, sports catalog, and platform business rules (commission bps, hold TTL, default cancellation cutoff) live in PostgreSQL reference/config tables so pan-India expansion requires DB rows only.

## 2. Reference & Configuration Tables (DB-Driven Pan-India Rollout)

1. **`cities`**: `id` (UUID PK), `name` (VARCHAR(100)), `slug` (VARCHAR(100) UNIQUE), `state` (VARCHAR(100)), `is_active` (BOOLEAN, default true), `created_at` (TIMESTAMPTZ).
2. **`serviceable_localities`**: `id` (UUID PK), `city_id` (FK `cities.id`), `name` (VARCHAR(100)), `slug` (VARCHAR(100)), `center_point` (`GEOMETRY(Point, 4326)`), `service_radius_meters` (INTEGER), `is_active` (BOOLEAN, default true), `UNIQUE (city_id, slug)`.
3. **`sports_catalog`**: `id` (UUID PK), `slug` (VARCHAR(50) UNIQUE — e.g., `badminton`, `pickleball`, `box_cricket`), `display_name` (VARCHAR(100)), `sport_asset_key` (VARCHAR(50)), `fallback_asset_key` (VARCHAR(50)), `is_active` (BOOLEAN, default true).
4. **`platform_configs`**: `key` (VARCHAR(80) PK — e.g., `marketplace_commission_bps`, `default_hold_ttl_seconds`, `default_cancellation_cutoff_minutes`), `value_json` (JSONB NOT NULL), `updated_at` (TIMESTAMPTZ).

## 3. Core Operational & Financial Tables

5. **`users`**: `id` (UUID PK), `phone` (VARCHAR(15) UNIQUE NOT NULL, E.164 `+91...`), `full_name` (VARCHAR(100)), `role` (VARCHAR(20) NOT NULL default `'player'`: `'player' | 'venue_owner' | 'venue_staff' | 'admin'`), `created_at`, `updated_at`.
6. **`venues`**: `id` (UUID PK), `owner_id` (FK `users.id`), `locality_id` (FK `serviceable_localities.id`), `name` (VARCHAR(150)), `slug` (VARCHAR(150) UNIQUE), `address` (TEXT), `location` (`GEOMETRY(Point, 4326)` + GIST index), `upi_id` (VARCHAR(100)), `bank_account_number` (VARCHAR(50)), `bank_ifsc` (VARCHAR(20)), `cancellation_cutoff_minutes` (INTEGER NULLABLE — falls back to `platform_configs`), `is_active` (BOOLEAN default true), `created_at`.
7. **`courts`**: `id` (UUID PK), `venue_id` (FK `venues.id`), `sport_id` (FK `sports_catalog.id`), `name` (VARCHAR(50)), `surface_type` (VARCHAR(50)), `is_active` (BOOLEAN default true), `created_at`.
8. **`pricing_rules`**: `id` (UUID PK), `court_id` (FK `courts.id`), `day_of_week` (SMALLINT 0–6), `start_time` (TIME), `end_time` (TIME), `price_paise` (INTEGER NOT NULL, CHECK `> 0`), `created_at`.
9. **`bookings`**: `id` (UUID PK), `booking_reference` (VARCHAR(20) UNIQUE), `court_id` (FK `courts.id`), `user_id` (FK `users.id`), `slot_date` (DATE in `Asia/Kolkata`), `start_time` (TIME), `end_time` (TIME), `base_price_paise` (INTEGER), `platform_fee_paise` (INTEGER default 0), `total_price_paise` (INTEGER), `status` (`'pending_payment' | 'confirmed' | 'checked_in' | 'cancelled' | 'expired'`), `booking_source` (`'direct_link' | 'walk_in' | 'marketplace'`), `razorpay_order_id`, `razorpay_payment_id`, `check_in_pin` (VARCHAR(6)), `qr_code_secret` (VARCHAR(64)), `checked_in_at` (TIMESTAMPTZ), `expires_at` (TIMESTAMPTZ), `created_at`.
10. **`venue_regulars`**: `id` (UUID PK), `venue_id` (FK `venues.id`), `user_id` (FK `users.id`), `first_source` (`'direct_link' | 'walk_in'`), `is_direct_regular` (BOOLEAN default true), `created_at`, `UNIQUE (venue_id, user_id)`.
11. **`ledger_accounts`**: `id` (UUID PK), `venue_id` (FK `venues.id` NULLABLE — NULL denotes platform account), `account_type` (`'gateway_receivable' | 'venue_payable' | 'platform_fee_revenue' | 'customer_refund_payable'`), `currency` (VARCHAR(3) default `'INR'`), `created_at`, `UNIQUE NULLS NOT DISTINCT (venue_id, account_type)`.
12. **`ledger_entries`**: `id` (UUID PK), `transaction_group_id` (UUID NOT NULL), `account_id` (FK `ledger_accounts.id`), `booking_id` (FK `bookings.id` NULLABLE), `settlement_id` (FK `venue_settlements.id` NULLABLE), `entry_type` (`'debit' | 'credit'`), `amount_paise` (INTEGER CHECK `> 0`), `idempotency_key` (VARCHAR(120) UNIQUE), `description` (TEXT), `created_at`.
13. **`venue_settlements`**: `id` (UUID PK), `venue_id` (FK `venues.id`), `payout_reference` (VARCHAR(100) UNIQUE), `settlement_date` (DATE), `amount_paise` (INTEGER), `status` (`'processing' | 'settled' | 'failed'`), `razorpayx_payout_id`, `created_at`.
14. **`webhook_events`**: `id` (UUID PK), `provider` (VARCHAR(30)), `event_key` (VARCHAR(120) UNIQUE), `event_type` (VARCHAR(60)), `payload_hash` (VARCHAR(64)), `processed_at` (TIMESTAMPTZ).
15. **`notification_logs`**: `id` (UUID PK), `booking_id` (FK `bookings.id`), `recipient_phone` (VARCHAR(15)), `channel` (VARCHAR(20) default `'whatsapp'`), `template_name` (VARCHAR(50)), `external_message_id` (VARCHAR(100)), `status` (VARCHAR(20) default `'dispatched'`), `created_at`.

## 4. Separate Prod Reference Seed vs. Dev Sample Seed

- **`packages/db/src/seed-prod-reference.ts`** (Prod-safe, idempotent): Seeds initial city (`Hyderabad`), 5 active West Hyderabad `serviceable_localities` (`Gachibowli`, `Kondapur`, `Kokapet`, `Manikonda`, `Narsingi`), 3 active `sports_catalog` entries (`badminton`, `pickleball`, `box_cricket`), default `platform_configs`, and platform `ledger_accounts`. Zero fake users or venues.
- **`packages/db/src/seed-dev.ts`** (Dev-only — aborts if `APP_ENV=production`): Calls `assertNonProductionDatabase()`, runs reference seed, and idempotently populates 5 realistic West Hyderabad sample venues (`Gachibowli Smash Arena` — 4 badminton courts ₹450/hr, `Kondapur Dinks & Volleys` — 3 pickleball courts ₹600/hr, `Kokapet Turf & Box Arena` — 2 box cricket courts ₹1,200/hr, `Manikonda Sports Hub` — 6 badminton courts ₹500/hr, `Narsingi Strike Turf` — 2 box cricket courts ₹1,100/hr) plus 06:00–23:00 pricing rules.
