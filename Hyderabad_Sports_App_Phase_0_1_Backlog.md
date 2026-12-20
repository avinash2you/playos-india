# PlayOS India — Phase 0 & Phase 1 Granular Execution Backlog (50 Atomic Tasks)

**Repository:** `playos-india` (Public — Pan-India Architecture, Phase 0 & 1 Launch in West Hyderabad)  
**Target Agent:** Antigravity (Autonomous Lead Software Engineer)  
**Strictly Out of Scope (Phase 2/3):** React Native/Expo mobile app, escrow open-game split-pay, Elo skill ratings, Emergency Sub Radar, tournament brackets, coaching, e-commerce, IoT hardware.

## Non-Negotiable Engineering & Design Standards

| Standard | Locked Rule |
| :--- | :--- |
| Zero Hardcoded Dynamic Data | Cities, serviceable localities, sports catalog, venues, courts, operating hours, pricing rules, cancellation cutoffs, and commission bps live in PostgreSQL reference/config tables — never hardcoded in UI or API code. Expanding beyond Hyderabad across India requires DB rows only, zero code changes. |
| Separate Dev DB & Prod DB | Strict environment isolation (`APP_ENV=development` vs. `production`): Supabase Dev DB + Upstash Dev Redis + Razorpay Test keys for development/CI; Supabase Prod DB + Upstash Prod Redis + Razorpay Live keys for production. Dev seed scripts programmatically abort if pointed at Prod DB. |
| Visual Design System | Deep Slate `#0F172A`, Electric Emerald `#059669`, Warning Amber `#D97706`, Muted Slate `#64748B`, `Inter` typography with `tabular-nums`, mobile-first `44px+` tap targets, WCAG >= 4.5:1 contrast. |
| Local Assets Only | 10 Antigravity-generated local assets under `apps/web/public/images/` wired via `packages/ui/src/assets.ts`. Zero external stock URLs. |
| Currency & Timezone | 64-bit integer paise (`100 paise = ₹1.00`, zero floats); `Asia/Kolkata` (IST, UTC+05:30); E.164 Indian phone (`+91XXXXXXXXXX`). |
| Anti-Double-Booking | Tier 1: Redis `SET venue:{venueId}:court:{courtId}:slot:{YYYY-MM-DD}:{HH:mm} {userId} NX EX 300`; Tier 2: PostgreSQL partial unique index on `(court_id, slot_date, start_time) WHERE status NOT IN ('cancelled', 'expired')`. |
| Payments & Ledger | Abstracted `PaymentProvider` (`packages/payments`) for Razorpay PG + RazorpayX T+1 payouts; append-only balanced double-entry ledger (`SUM(debit) === SUM(credit)`); `webhook_events` + `idempotency_key`. |

## Epic Dependency Matrix

| Epic | Title | Tasks | Depends On |
| :--- | :--- | :--- | :--- |
| Epic 1 | Monorepo Foundation, Dev/Prod DB Separation, Docs & Schema | 7 tasks | None |
| Epic 2 | Antigravity Visual Asset Pack & Design System | 5 tasks | Epic 1 |
| Epic 3 | Phone OTP Authentication & Role-Based Access Control | 5 tasks | Epic 1, Epic 2 (UI) |
| Epic 4 | Venue OS — Onboarding, Court Setup & Dynamic Pricing | 6 tasks | Epic 2, Epic 3 |
| Epic 5 | Real-Time Availability Engine & 5-Minute Redis Slot Locking | 4 tasks | Epic 1, Epic 4 |
| Epic 6 | Razorpay UPI Checkout, Idempotent Webhooks & Double-Entry Ledger | 4 tasks | Epic 1, Epic 5 |
| Epic 7 | Public Branded Venue Booking Web App (`/v/[slug]`) | 5 tasks | Epic 2, Epic 5, Epic 6 |
| Epic 8 | Venue OS Live Operations — Receptionist Grid, Walk-In & QR Check-In | 5 tasks | Epic 6, Epic 7 |
| Epic 9 | Cancellation, 100% Full-Refund Engine & T+1 Settlement Dashboard | 5 tasks | Epic 6 |
| Epic 10 | Concurrency, Ledger Integrity & End-to-End Verification Suite | 4 tasks | Epics 1–9 |

## Epic 1: Monorepo Foundation, Dev/Prod DB Separation, Docs & Schema

**Goal:** Establish an isolated Turborepo + pnpm monorepo, strict Dev DB vs. Prod DB environment separation, zero-hardcoding DB-driven configuration tables for pan-India expansion (starting with West Hyderabad), PostgreSQL + PostGIS schema with mathematical anti-double-booking, and an immutable append-only double-entry ledger.

### User Stories
- US-1.1: As a platform engineer, I want an isolated Turborepo + pnpm monorepo with CI checks and separate Dev/Prod DB configs so development testing never touches production data.
- US-1.2: As a product architect, I want cities, localities, sports, amenities, pricing, and fee rules stored in PostgreSQL reference tables (never hardcoded) so we can launch in West Hyderabad and expand pan-India with zero code changes.
- US-1.3: As a backend architect, I want integer-paise currency columns, an append-only double-entry ledger, and a partial unique booking index so financial corruption and double-bookings are impossible at the database layer.

### Atomic Tasks

#### E1-T1 `[Infra]` Scaffold Turborepo + pnpm Monorepo & GitHub Actions CI
- **Description:** Initialize the root Turborepo monorepo using pnpm workspaces with strict boundary isolation between web UI, database, validators, payments, and shared UI packages. Reserve `apps/mobile/` for Phase 2 without installing Expo yet.
- **Technical & Design Specification:** Configure `pnpm-workspace.yaml` for `apps/*` and `packages/*`. Initialize Next.js 14 (App Router, strict TypeScript) in `apps/web`. Define Turbo tasks: `build`, `dev`, `typecheck`, `lint`, `test`. Add `.github/workflows/ci.yml` running `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, and `pnpm test` on every PR.
- **Target File Paths:** `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.github/workflows/ci.yml`, `apps/web/package.json`, `apps/mobile/.gitkeep`, `packages/db/package.json`, `packages/validators/package.json`, `packages/payments/package.json`, `packages/ui/package.json`
- **Acceptance Criteria:**
  - [ ] Single root `pnpm-lock.yaml` resolves all workspace dependencies cleanly.
  - [ ] `pnpm typecheck && pnpm lint` exits with code 0 across all packages.
  - [ ] CI workflow triggers on push and pull_request targeting `main`.
- **Automated Tests Required:** CI dry-run passes `pnpm typecheck && pnpm lint` with zero errors.
- **Dependencies:** `None`

#### E1-T2 `[Infra/DB]` Configure Strict Dev DB vs. Prod DB Environments & Safety Guards
- **Description:** Establish strict separation between Development DB (Supabase Dev project + Upstash Dev Redis + Razorpay Test keys) and Production DB (Supabase Prod project + Upstash Prod Redis + Razorpay Live keys) with programmatic guards preventing dev seeds or destructive resets from ever running against Prod.
- **Technical & Design Specification:** Validate `APP_ENV` (`development | staging | production`), `DATABASE_URL`, `REDIS_URL`, and provider keys at startup using Zod. Implement `assertNonProductionDatabase()` guard inside `packages/db/src/env.ts` that aborts immediately if `APP_ENV === 'production'` or `NODE_ENV === 'production'` when any dev seed or test reset script is invoked. Add separate root scripts: `db:migrate:dev`, `db:migrate:prod`, `db:seed:dev`, and `db:seed:prod-ref` (reference config only).
- **Target File Paths:** `.env.example`, `.env.development.example`, `.env.production.example`, `packages/db/src/env.ts`, `packages/db/src/client.ts`, `packages/db/src/__tests__/env-guard.test.ts`
- **Acceptance Criteria:**
  - [ ] App boots cleanly against Dev DB using `.env.development` and Prod DB using `.env.production` with zero hardcoded connection strings.
  - [ ] Running `db:seed:dev` with `APP_ENV=production` exits non-zero before executing any SQL.
  - [ ] All external service credentials (Supabase, Upstash, Razorpay, WhatsApp) are loaded exclusively from environment variables.
- **Automated Tests Required:** Vitest unit tests verify `assertNonProductionDatabase()` throws in production mode and passes in development/test mode.
- **Dependencies:** `Depends on: E1-T1`

#### E1-T3 `[Docs]` Commit Five Canonical `/docs/` Architecture & Engineering Specs
- **Description:** Commit the five reconciled engineering specification files into `/docs/` so Antigravity and human reviewers share one authoritative contract covering pan-India DB-driven design, Dev/Prod DB separation, and Phase 1 constraints.
- **Technical & Design Specification:** Include exact monorepo rules, 10 local asset definitions, PostgreSQL + PostGIS schema (with DB-driven `serviceable_regions`, `sports_catalog`, and `platform_configs`), 14 REST endpoints, standardized error envelope, and Antigravity PR checklist.
- **Target File Paths:** `docs/ARCHITECTURE.md`, `docs/ASSET_MANIFEST.md`, `docs/DATABASE_SCHEMA.md`, `docs/API_CONTRACTS.md`, `docs/AGENT_RULES.md`
- **Acceptance Criteria:**
  - [ ] All five Markdown specification files exist under `/docs/` on `main`.
  - [ ] Zero contradictory Redis lock keys, asset filenames, or SQL index names across docs.
- **Automated Tests Required:** Markdown lint and repo verification pass cleanly.
- **Dependencies:** `Depends on: E1-T1`

#### E1-T4 `[Backend]` Shared Zod Validators, Integer-Paise Guards & Error Envelope (`packages/validators`)
- **Description:** Create the shared runtime validation layer for API payloads, query params, and DB guards without hardcoding dynamic business lists (cities, localities, sports, prices, or commission rates).
- **Technical & Design Specification:** Export system-level state enums (`UserRole`, `BookingStatus`, `BookingSource`, `LedgerAccountType`, `LedgerEntryType`, `SettlementStatus`), E.164 Indian phone validator (`/^\+91[6-9]\d{9}$/`), integer paise guards (`z.number().int().nonnegative()` and `positive()`), IST date (`YYYY-MM-DD`) and slot time (`HH:mm`), and standardized `{ error: { code, message, details? } }` envelope. Dynamic slugs (`sportSlug`, `citySlug`, `localitySlug`) are validated as clean URL slugs and checked against DB tables at runtime.
- **Target File Paths:** `packages/validators/src/enums.ts`, `packages/validators/src/errors.ts`, `packages/validators/src/common.ts`, `packages/validators/src/index.ts`, `packages/validators/src/__tests__/common.test.ts`
- **Acceptance Criteria:**
  - [ ] Floating-point currency values (e.g., `450.5`), negative paise, and malformed phone numbers are rejected.
  - [ ] No city names, locality names, or venue prices are hardcoded in validator enums.
- **Automated Tests Required:** Vitest suite covers valid/invalid paise, E.164 phones, IST dates, and error envelope serialization.
- **Dependencies:** `Depends on: E1-T1`

#### E1-T5 `[DB]` Core Drizzle Schema & PostGIS Migration (`0001_core_tables.sql`)
- **Description:** Define all core PostgreSQL 16 + PostGIS tables in Drizzle ORM, including DB-driven reference tables (`cities`, `serviceable_localities`, `sports_catalog`, `platform_configs`) plus `users`, `venues`, `courts`, `pricing_rules`, `bookings`, and `venue_regulars` with the mathematical partial unique anti-double-booking index.
- **Technical & Design Specification:** Enable `postgis`. Store dynamic pan-India rollout data in `cities`, `serviceable_localities` (with PostGIS `boundary_polygon` / `center_point` and `is_active`), `sports_catalog` (`slug`, `display_name`, `fallback_asset_key`, `is_active`), and `platform_configs` (`key`, `value_json`, e.g., `marketplace_commission_bps`, `default_cancellation_cutoff_minutes`). Store all money columns as `BIGINT`/`INTEGER` paise. Enforce `CREATE UNIQUE INDEX unique_active_court_slot ON bookings (court_id, slot_date, start_time) WHERE status NOT IN ('cancelled', 'expired');`.
- **Target File Paths:** `packages/db/drizzle.config.ts`, `packages/db/src/schema/reference.ts`, `packages/db/src/schema/users.ts`, `packages/db/src/schema/venues.ts`, `packages/db/src/schema/bookings.ts`, `packages/db/src/schema/index.ts`, `packages/db/migrations/0001_core_tables.sql`, `packages/db/src/__tests__/booking-uniqueness.test.ts`
- **Acceptance Criteria:**
  - [ ] Migration `0001_core_tables.sql` applies cleanly on both Dev DB and Prod DB.
  - [ ] Inserting two active bookings for the same `(court_id, slot_date, start_time)` fails with PostgreSQL error `23505`.
  - [ ] Re-booking a slot whose previous row is `cancelled` or `expired` succeeds.
- **Automated Tests Required:** Integration test against Dev/Test PostgreSQL verifies partial unique index enforcement and foreign-key integrity.
- **Dependencies:** `Depends on: E1-T2, E1-T4`

#### E1-T6 `[DB]` Immutable Double-Entry Ledger, Settlements, Webhooks & Notifications (`0002_ledger_and_ops.sql`)
- **Description:** Create the append-only double-entry financial ledger (`ledger_accounts`, `ledger_entries`), `venue_settlements`, `webhook_events`, and `notification_logs` tables with database-level immutability triggers.
- **Technical & Design Specification:** Enforce `CHECK (amount_paise > 0)`, unique `idempotency_key`, and `transaction_group_id` on `ledger_entries`. Add PostgreSQL trigger rejecting `UPDATE` and `DELETE` on `ledger_entries`. Add `UNIQUE NULLS NOT DISTINCT (venue_id, account_type)` on `ledger_accounts` and unique `event_key` on `webhook_events`.
- **Target File Paths:** `packages/db/src/schema/ledger.ts`, `packages/db/src/schema/webhooks.ts`, `packages/db/src/schema/notifications.ts`, `packages/db/migrations/0002_ledger_and_ops.sql`, `packages/db/src/__tests__/ledger-immutability.test.ts`
- **Acceptance Criteria:**
  - [ ] `UPDATE` and `DELETE` statements on `ledger_entries` are rejected by PostgreSQL.
  - [ ] `amount_paise <= 0` fails the `CHECK` constraint and duplicate `idempotency_key` fails with `23505`.
- **Automated Tests Required:** Integration test verifies append-only immutability, positive-amount check, and idempotency uniqueness.
- **Dependencies:** `Depends on: E1-T5`

#### E1-T7 `[DB]` Separate Prod Reference Seed & Dev West Hyderabad Sample Seed Scripts
- **Description:** Split seeding into (1) an idempotent Prod-safe reference seed (initial launch city Hyderabad, 5 active West Hyderabad localities, 3 active sports, platform config rows, and platform ledger accounts) and (2) a Dev-only sample seed populating 5 realistic West Hyderabad venues and 17 courts.
- **Technical & Design Specification:** `seed-prod-reference.ts` safely upserts initial `cities`, `serviceable_localities` (Gachibowli, Kondapur, Kokapet, Manikonda, Narsingi), `sports_catalog` (badminton, pickleball, box_cricket), `platform_configs` (`marketplace_commission_bps = 800`, `default_hold_ttl_seconds = 300`), and platform `ledger_accounts`. `seed-dev.ts` calls `assertNonProductionDatabase()` first, then idempotently inserts the 5 sample West Hyderabad venues, 17 courts, and 06:00–23:00 pricing rules. `spatial.ts` validates coordinates dynamically against active `serviceable_localities` rows in the DB (never a hardcoded bounding box).
- **Target File Paths:** `packages/db/src/seed-prod-reference.ts`, `packages/db/src/seed-dev.ts`, `packages/db/src/spatial.ts`, `packages/db/src/__tests__/seed-and-spatial.test.ts`
- **Acceptance Criteria:**
  - [ ] Running `seed-prod-reference.ts` twice is idempotent and inserts zero fake venues or fake users.
  - [ ] Running `seed-dev.ts` twice on Dev DB produces exactly 5 venues and 17 courts with zero duplicates, and aborts if pointed at Prod DB.
  - [ ] Adding a new city/locality row in DB immediately enables spatial validation for that region with zero code changes.
- **Automated Tests Required:** Tests verify idempotency, Prod-DB safety guard on dev seed, and DB-driven PostGIS locality lookup.
- **Dependencies:** `Depends on: E1-T6`

## Epic 2: Antigravity Visual Asset Pack & Design System

**Goal:** Generate all 10 local visual assets natively via Antigravity (zero external URLs), lock them into the strongly typed `APP_ASSETS` registry, and configure the Deep Slate + Electric Emerald design system before any UI views are constructed.

### User Stories
- US-2.1: As a product designer, I want all 10 sport, hero, fallback, empty-state, and OpenGraph visuals stored locally and strongly typed so images load instantaneously with zero broken links.
- US-2.2: As a frontend engineer, I want shared Tailwind tokens and accessible shadcn/ui components so public booking and Venue OS screens feel fast, modern, and cohesive.

### Atomic Tasks

#### E2-T1 `[Design]` Generate Hero & Sport Category WebP Assets (4 Local Assets)
- **Description:** Generate the landing hero banner and three sport category cover visuals locally via Antigravity following the exact architectural lighting and dark-slate/emerald palette guidelines.
- **Technical & Design Specification:** Hero: 1920x1080 (16:9) WebP, upscale indoor sports facility at evening, wooden badminton courts + floodlit turf visible through glass, dark slate + emerald LED accents, no humans. Sports: 800x600 (4:3) WebP for badminton, pickleball, and box cricket. Zero external URLs.
- **Target File Paths:** `apps/web/public/images/hero/hyderabad-sports-hero.webp`, `apps/web/public/images/sports/badminton.webp`, `apps/web/public/images/sports/pickleball.webp`, `apps/web/public/images/sports/box-cricket.webp`
- **Acceptance Criteria:**
  - [ ] All 4 WebP files exist at exact paths with valid WebP headers and matching aspect ratios.
  - [ ] Each file is optimized for mobile web delivery (< 250 KB).
- **Automated Tests Required:** Asset dimensions and file existence validated by automated check.
- **Dependencies:** `Depends on: E1-T3`

#### E2-T2 `[Design]` Generate Venue Fallbacks, Empty States & WhatsApp OG Banner (6 Local Assets)
- **Description:** Generate default venue card fallbacks, empty-state/confirmation badge illustrations, and the high-contrast WhatsApp OpenGraph share card locally.
- **Technical & Design Specification:** Fallbacks: 1200x800 (3:2) WebP per sport. Empty states: 600x600 (1:1) WebP dark slate + emerald minimalist 3D vector illustrations. OG Card: 1200x630 (1.91:1) PNG for universal WhatsApp link unfurl compatibility.
- **Target File Paths:** `apps/web/public/images/fallbacks/venue-badminton-default.webp`, `apps/web/public/images/fallbacks/venue-pickleball-default.webp`, `apps/web/public/images/fallbacks/venue-cricket-default.webp`, `apps/web/public/images/empty-states/no-bookings.webp`, `apps/web/public/images/empty-states/slot-confirmed-badge.webp`, `apps/web/public/images/og/whatsapp-venue-share.png`
- **Acceptance Criteria:**
  - [ ] All 6 files exist at exact paths (5 WebP + 1 PNG) with exact dimensions.
  - [ ] Zero external image links or watermarks.
- **Automated Tests Required:** Automated check verifies image headers and dimensions.
- **Dependencies:** `Depends on: E1-T3`

#### E2-T3 `[Design/UI]` Strongly Typed `APP_ASSETS` Registry & Zero-External-URL Build Guard
- **Description:** Create the strongly typed asset registry mapping DB `fallback_asset_key` values to local `/images/...` paths and add a CI build guard banning external stock URLs.
- **Technical & Design Specification:** Export `APP_ASSETS` and `resolveAssetByKey(assetKey: string)` with safe fallback so DB-driven `sports_catalog.fallback_asset_key` resolves cleanly without hardcoding sport lists in UI code. Add a Vitest scanner that fails if any registered file is missing on disk or if any `unsplash.com`, `pexels.com`, `pixabay.com`, `freepik.com`, or `placeholder.com` URL exists in source code.
- **Target File Paths:** `packages/ui/src/assets.ts`, `packages/ui/src/__tests__/assets.test.ts`
- **Acceptance Criteria:**
  - [ ] Every path in `APP_ASSETS` exists on disk under `apps/web/public/`.
  - [ ] Introducing an external stock URL in `apps/web` or `packages/ui` causes `pnpm test` to fail.
- **Automated Tests Required:** Vitest asset integrity & external-URL scanner passes.
- **Dependencies:** `Depends on: E2-T1, E2-T2`

#### E2-T4 `[Design/UI]` Tailwind Design Tokens, Inter Typography & INR Paise Formatter
- **Description:** Configure the canonical visual design system (Deep Slate `#0F172A`, Electric Emerald `#059669`, Warning Amber `#D97706`, `Inter` font with tabular numerals) and pure integer-paise-to-INR formatting utilities.
- **Technical & Design Specification:** Define semantic CSS variables for surfaces, borders, text (WCAG >= 4.5:1 contrast), and slot states (`available`, `held`, `booked`, `checked-in`). Implement `formatInrFromPaise(paise: number)` using integer division/modulo only (zero floating-point currency math).
- **Target File Paths:** `packages/ui/tailwind.config.ts`, `packages/ui/src/styles/globals.css`, `packages/ui/src/utils/currency.ts`, `apps/web/tailwind.config.ts`, `apps/web/src/app/layout.tsx`
- **Acceptance Criteria:**
  - [ ] `formatInrFromPaise(45000)` returns `'₹450.00'` and `formatInrFromPaise(120050)` returns `'₹1,200.50'`.
  - [ ] `Inter` loads via `next/font/google` with zero layout shift.
- **Automated Tests Required:** Vitest unit tests verify integer paise formatting edge cases (`0`, `50`, `45000`, `1250000`).
- **Dependencies:** `Depends on: E2-T3`

#### E2-T5 `[UI/Design]` Core Accessible shadcn/ui Primitives (`packages/ui`)
- **Description:** Build reusable, accessible Radix UI + Tailwind primitives tailored for mobile-first slot grids, bottom-sheet checkouts, and dense Venue OS dashboards.
- **Technical & Design Specification:** Include minimum `44px` mobile touch targets, keyboard navigation, focus-visible rings, and semantic `Badge` variants (`available`, `held`, `booked`, `verified`).
- **Target File Paths:** `packages/ui/src/components/button.tsx`, `packages/ui/src/components/card.tsx`, `packages/ui/src/components/badge.tsx`, `packages/ui/src/components/dialog.tsx`, `packages/ui/src/components/sheet.tsx`, `packages/ui/src/components/input.tsx`, `packages/ui/src/components/select.tsx`, `packages/ui/src/components/toast.tsx`, `packages/ui/src/index.ts`
- **Acceptance Criteria:**
  - [ ] All primitives compile cleanly with strict TypeScript and export from `@repo/ui`.
  - [ ] `Sheet` supports bottom slide-up drawer on mobile viewports.
- **Automated Tests Required:** Testing Library smoke tests confirm accessible roles and variant rendering.
- **Dependencies:** `Depends on: E2-T4`

## Epic 3: Phone OTP Authentication & Role-Based Access Control

**Goal:** Deliver frictionless `+91` Indian Phone OTP authentication with Redis rate limiting, HTTP-only session cookies, strict RBAC middleware, and mobile-first login UIs.

### User Stories
- US-3.1: As a player, I want to verify my `+91` phone number via 6-digit OTP inline during checkout so I can book without passwords.
- US-3.2: As a venue owner or staff member, I want role-protected routes and APIs so unauthorized users cannot access pricing, grids, or settlements.

### Atomic Tasks

#### E3-T1 `[Backend]` OTP Provider Abstraction, Redis Rate Limiter & Session Token Service
- **Description:** Build the pluggable `OtpProvider` interface (Console mock for Dev/Test, SMS/WhatsApp provider for Prod), Redis OTP storage with rate limiting, and signed HTTP-only session cookies.
- **Technical & Design Specification:** Store SHA-256 hashed 6-digit OTPs in Redis (`otp:{phone}`, TTL from `platform_configs` or default 300s). Enforce sliding-window rate limit (`429 TOO_MANY_REQUESTS` after 3 requests in 10 minutes). Sign HTTP-only, `Secure`, `SameSite=Lax` cookies with `SESSION_SECRET` env var.
- **Target File Paths:** `packages/validators/src/auth.ts`, `apps/web/src/lib/auth/otp-provider.ts`, `apps/web/src/lib/auth/session.ts`, `apps/web/src/lib/auth/__tests__/otp-provider.test.ts`
- **Acceptance Criteria:**
  - [ ] 4th OTP send within 10 minutes returns `429`.
  - [ ] Expired or mismatched OTP fails verification cleanly.
- **Automated Tests Required:** Vitest tests cover OTP hashing, TTL expiration, rate-limit `429`, and cookie signing/verification.
- **Dependencies:** `Depends on: E1-T4, E1-T5`

#### E3-T2 `[Backend]` Auth API Route Handlers (`otp/send`, `otp/verify`, `logout`)
- **Description:** Implement the REST endpoints for requesting an OTP, verifying the OTP to upsert the user in PostgreSQL and issue a session cookie, and logging out.
- **Technical & Design Specification:** `POST /api/auth/otp/send` accepts `{ phone }` -> `{ success: true, message }`. `POST /api/auth/otp/verify` accepts `{ phone, otp }`, upserts `users` row (default role `player`), sets HTTP-only cookie, returns `{ success: true, user: UserDTO }`. Return standardized error envelope on `400`, `401`, `429`.
- **Target File Paths:** `apps/web/src/app/api/auth/otp/send/route.ts`, `apps/web/src/app/api/auth/otp/verify/route.ts`, `apps/web/src/app/api/auth/logout/route.ts`, `apps/web/src/app/api/auth/__tests__/auth-routes.test.ts`
- **Acceptance Criteria:**
  - [ ] First-time phone numbers auto-create a `player` record in PostgreSQL.
  - [ ] Returning users preserve their existing DB role (`venue_owner`, `venue_staff`, `admin`).
  - [ ] Invalid OTP returns `401` with standardized error envelope.
- **Automated Tests Required:** Integration tests verify DB upsert, cookie attributes (`HttpOnly`, `SameSite=Lax`), and error codes.
- **Dependencies:** `Depends on: E3-T1`

#### E3-T3 `[Backend]` Next.js RBAC Middleware & Venue Ownership Authorization Guards
- **Description:** Enforce route-level and API-level Role-Based Access Control across `player`, `venue_staff`, `venue_owner`, and `admin` roles, including per-venue ownership checks from the DB.
- **Technical & Design Specification:** Public routes: `/v/[slug]`, `/api/public/*`, `/api/auth/*`, `/api/webhooks/razorpay`. Protected routes: `/dashboard/*` and `/api/venue-os/*`. `venue_staff` allowed only on assigned venue's desk grid, walk-ins, and check-in; `venue_owner`/`admin` required for venue onboarding, courts, pricing rules, and settlements.
- **Target File Paths:** `apps/web/src/middleware.ts`, `apps/web/src/lib/auth/rbac.ts`, `apps/web/src/lib/auth/__tests__/rbac.test.ts`
- **Acceptance Criteria:**
  - [ ] Unauthenticated requests to `/api/venue-os/*` return `401`.
  - [ ] `player` receives `403` on all `/api/venue-os/*` routes.
  - [ ] `venue_staff` receives `403` on pricing and settlements, `200` on grid/check-in.
- **Automated Tests Required:** Unit tests cover all 4 roles across public, staff, and owner endpoints.
- **Dependencies:** `Depends on: E3-T2`

#### E3-T4 `[UI/Design]` Venue OS Login Page (`/login`) with `+91` Phone & 6-Digit OTP UI
- **Description:** Build the mobile-responsive login page for venue owners and front-desk staff using `+91` phone input and auto-advancing 6-digit OTP boxes.
- **Technical & Design Specification:** Design: Deep Slate (`#0F172A`) centered card on soft slate background, fixed `+91` prefix, `inputMode='numeric'` 10-digit phone input, 6 segmented OTP inputs supporting SMS autofill (`autocomplete='one-time-code'`), 30-second resend timer, and clear error banners for `401`/`429`. Redirects authenticated staff/owners to `/dashboard/grid`.
- **Target File Paths:** `apps/web/src/app/login/page.tsx`, `apps/web/src/components/auth/PhoneOtpForm.tsx`
- **Acceptance Criteria:**
  - [ ] Users can paste a 6-digit OTP and auto-submit.
  - [ ] Resend button disables for 30 seconds after send and shows live countdown.
  - [ ] API `401` and `429` messages display cleanly inline.
- **Automated Tests Required:** Component tests verify phone validation, OTP paste, countdown timer, and error state.
- **Dependencies:** `Depends on: E2-T5, E3-T2`

#### E3-T5 `[UI/Design]` Inline Mobile OTP Quick-Login Widget (For Checkout Drawer)
- **Description:** Build a compact inline OTP authentication widget embedded directly inside the public booking checkout bottom sheet so players authenticate without leaving `/v/[slug]`.
- **Technical & Design Specification:** Design: Compact single-column inline block with `+91` input -> `Get OTP` emerald CTA -> 6-digit OTP input -> auto-verify callback `onAuthenticated(user)` without losing selected court/slot state.
- **Target File Paths:** `apps/web/src/components/booking/OtpQuickLogin.tsx`
- **Acceptance Criteria:**
  - [ ] Player authenticates inside the drawer with zero page reload.
  - [ ] Parent checkout drawer immediately proceeds to slot hold upon `onAuthenticated`.
- **Automated Tests Required:** Component test verifies state preservation and callback invocation.
- **Dependencies:** `Depends on: E3-T4`

## Epic 4: Venue OS — Onboarding, Court Setup & Dynamic Pricing

**Goal:** Enable venue owners to onboard facilities against DB-driven serviceable localities, claim branded `/v/[slug]` links, configure courts from DB-driven sports catalog, and manage dynamic hourly pricing rules in integer paise.

### User Stories
- US-4.1: As a venue owner, I want to onboard my venue by picking from active DB-driven cities/localities and claiming my `/v/[slug]` URL so I can share my 0%-commission link immediately.
- US-4.2: As a venue owner, I want to configure courts and set weekday off-peak, weekday evening peak, and weekend hourly rates without overlapping rules.

### Atomic Tasks

#### E4-T1 `[Backend]` Public Reference Catalog API (`GET /api/public/config` — Cities, Localities & Sports)
- **Description:** Expose a lightweight cached API returning active `cities`, `serviceable_localities`, and `sports_catalog` directly from PostgreSQL so zero dropdowns or filters ever hardcode dynamic data in the frontend.
- **Technical & Design Specification:** Query active rows (`is_active = true`) from `cities`, `serviceable_localities`, and `sports_catalog`, returning `{ cities, localities, sports }`. Cache-control `s-maxage=60, stale-while-revalidate=300`.
- **Target File Paths:** `apps/web/src/app/api/public/config/route.ts`, `apps/web/src/app/api/public/config/__tests__/config.test.ts`
- **Acceptance Criteria:**
  - [ ] Returns active West Hyderabad localities and 3 launch sports from DB.
  - [ ] Adding a new active city/sport in DB appears immediately in API response without code deploy.
- **Automated Tests Required:** Integration test confirms inactive rows are excluded and newly inserted DB rows appear.
- **Dependencies:** `Depends on: E1-T7`

#### E4-T2 `[Backend]` Venue Onboarding API (`POST /api/venue-os/venues`) & Branded Slug Generator
- **Description:** Allow authenticated venue owners to create a venue profile validated against active DB `serviceable_localities`, generate a unique branded slug, and automatically provision its `venue_payable` ledger account.
- **Technical & Design Specification:** Validate `{ name, localityId, address, lat, lng, upiId }` against active `serviceable_localities` in DB + PostGIS coordinate check (`ST_SetSRID(ST_MakePoint(lng, lat), 4326)`). Reject reserved slugs (`admin`, `api`, `dashboard`, `login`, `v`, `bookings`, `support`, `terms`). Wrap `venues` insert + `ledger_accounts` (`venue_payable`) insert in one DB transaction.
- **Target File Paths:** `packages/validators/src/venue.ts`, `apps/web/src/lib/venues/slug.ts`, `apps/web/src/app/api/venue-os/venues/route.ts`, `apps/web/src/app/api/venue-os/venues/__tests__/venues.test.ts`
- **Acceptance Criteria:**
  - [ ] Valid onboarding returns `201` with `{ venue }` and creates the `venue_payable` ledger account.
  - [ ] Reserved slugs or inactive/non-existent `localityId` return `400`.
  - [ ] Unauthenticated/player requests return `401`/`403`.
- **Automated Tests Required:** Integration tests cover valid creation, reserved slug rejection, inactive locality rejection, and transactional ledger account provisioning.
- **Dependencies:** `Depends on: E3-T3, E4-T1`

#### E4-T3 `[Backend]` Court Inventory API (`POST /api/venue-os/courts`)
- **Description:** Allow venue owners to add courts to their venue using active sports from `sports_catalog` in the DB.
- **Technical & Design Specification:** Validate `{ venueId, name, sportSlug, surfaceType }`. Verify `sportSlug` exists and is active in `sports_catalog`. Verify caller owns `venueId` (`403 Not Venue Owner`). Return `{ court: CourtDTO }`.
- **Target File Paths:** `apps/web/src/app/api/venue-os/courts/route.ts`, `apps/web/src/app/api/venue-os/courts/__tests__/courts.test.ts`
- **Acceptance Criteria:**
  - [ ] Owner can add courts for any active sport in `sports_catalog`.
  - [ ] Non-owners receive `403` and unknown/inactive `sportSlug` returns `400`.
- **Automated Tests Required:** Integration tests verify ownership check, DB sport lookup, and creation response.
- **Dependencies:** `Depends on: E4-T2`

#### E4-T4 `[Backend]` Dynamic Hourly Pricing Rules API (`POST /api/venue-os/pricing-rules`) & Calculator
- **Description:** Allow venue owners to configure day-of-week and time-window hourly rates in integer paise, rejecting overlapping rules, and provide a pure IST price resolver.
- **Technical & Design Specification:** Validate `{ courtId, dayOfWeek, startTime, endTime, pricePaise }` (strict integer `pricePaise > 0`, `startTime < endTime`). Check existing DB rules for overlap on `(court_id, day_of_week)` and return `400 OVERLAPPING_PRICING_RULE` if conflicted. Export `resolveSlotPricePaise(rules, slotDateIST, startTime)`.
- **Target File Paths:** `apps/web/src/app/api/venue-os/pricing-rules/route.ts`, `apps/web/src/lib/pricing/calculator.ts`, `apps/web/src/lib/pricing/__tests__/calculator.test.ts`
- **Acceptance Criteria:**
  - [ ] Overlapping time windows on the same court/day return `400 OVERLAPPING_PRICING_RULE`.
  - [ ] Calculator resolves weekday base, weekday post-18:00 peak, and weekend rates in exact integer paise.
  - [ ] `venue_staff` receives `403`.
- **Automated Tests Required:** Unit + integration tests verify overlap detection, RBAC, and exact paise calculation across all 7 days.
- **Dependencies:** `Depends on: E4-T3`

#### E4-T5 `[UI/Design]` Venue OS Dashboard Layout & Onboarding Wizard (`/dashboard/onboarding`)
- **Description:** Build the role-aware Venue OS shell and the DB-driven venue onboarding wizard with live `/v/[slug]` preview and 1-click WhatsApp link copy.
- **Technical & Design Specification:** Design: Deep Slate (`#0F172A`) desktop sidebar + mobile bottom tab bar (`Live Grid`, `Check-In`, `Courts`, `Pricing`, `Settlements`; hide `Pricing`/`Settlements` for `venue_staff`). Onboarding form dynamically fetches cities/localities from `GET /api/public/config` (zero hardcoded city lists), shows live `/v/[slug]` preview, and displays an Emerald celebration card with 1-click Copy Link on completion.
- **Target File Paths:** `apps/web/src/app/dashboard/layout.tsx`, `apps/web/src/components/venue-os/DashboardNav.tsx`, `apps/web/src/app/dashboard/onboarding/page.tsx`, `apps/web/src/components/venue-os/OnboardingForm.tsx`
- **Acceptance Criteria:**
  - [ ] City and locality dropdowns populate dynamically from `/api/public/config`.
  - [ ] Role-based nav hides owner-only tabs from `venue_staff`.
  - [ ] Submitting valid venue details creates the venue and reveals the copyable `/v/[slug]` URL.
- **Automated Tests Required:** Component tests verify dynamic dropdown population, role nav filtering, and form validation.
- **Dependencies:** `Depends on: E2-T5, E4-T2`

#### E4-T6 `[UI/Design]` Court Inventory Manager & Visual Pricing Matrix Editor (`/dashboard/courts`, `/dashboard/pricing`)
- **Description:** Build the UI for venue owners to add/view courts (using DB-driven sports catalog and local `APP_ASSETS` thumbnails) and configure weekday/peak/weekend hourly pricing in `₹`.
- **Technical & Design Specification:** Design: Court cards with local sport imagery via `resolveAssetByKey(sport.fallbackAssetKey)`. Pricing Matrix Editor shows a clean day-by-hour grid with quick-fill chips (`Weekday Base`, `Weekday Peak 6–11 PM`, `Weekend All-Day`), converts user `₹` input to integer paise strictly at submit boundary, and surfaces overlap errors inline.
- **Target File Paths:** `apps/web/src/app/dashboard/courts/page.tsx`, `apps/web/src/app/dashboard/pricing/page.tsx`, `apps/web/src/components/venue-os/PricingMatrixEditor.tsx`
- **Acceptance Criteria:**
  - [ ] Sport selector populates from DB (`sports_catalog`), zero hardcoded sport arrays.
  - [ ] All API payloads send integer `pricePaise` (e.g., `₹450` -> `45000`).
  - [ ] Overlapping rule error from API highlights the conflicting row.
- **Automated Tests Required:** Component tests verify integer paise submission and overlap error handling.
- **Dependencies:** `Depends on: E4-T4, E4-T5`

## Epic 5: Real-Time Availability Engine & 5-Minute Redis Slot Locking

**Goal:** Build the real-time IST slot availability matrix and 5-minute atomic Upstash Redis distributed lock (`SET NX EX 300`) with DB expiration sweeping to prevent checkout race conditions.

### User Stories
- US-5.1: As a player, I want to view live `available`, `held`, and `booked` slots for any court and IST date so I never attempt to pay for a taken court.
- US-5.2: As a backend engineer, I want every checkout hold to acquire an atomic 300-second Redis lock and auto-expire abandoned holds so peak evening traffic never double-books.

### Atomic Tasks

#### E5-T1 `[Backend]` Upstash Redis Atomic Slot Lock (`SET NX EX 300`) & Ownership-Safe Release
- **Description:** Implement the distributed slot-locking primitive on Upstash Redis using atomic `SET NX EX 300`, ownership-checked Lua release, and TTL inspection for `retryAfterSeconds`.
- **Technical & Design Specification:** Canonical key: `venue:{venueId}:court:{courtId}:slot:{YYYY-MM-DD}:{HH:mm}`. Acquire via `SET <key> <userId> NX EX 300` (TTL configurable via `platform_configs`). Release via atomic Lua compare-and-delete so User B can never unlock User A's hold. Include in-memory mock strictly for unit tests.
- **Target File Paths:** `apps/web/src/lib/redis/client.ts`, `apps/web/src/lib/redis/slot-lock.ts`, `apps/web/src/lib/redis/__tests__/slot-lock.test.ts`
- **Acceptance Criteria:**
  - [ ] First caller receives `{ acquired: true }`; concurrent callers receive `{ acquired: false, retryAfterSeconds }`.
  - [ ] Non-owner release attempt leaves the lock intact.
- **Automated Tests Required:** 20-way parallel `Promise.all` Vitest test asserts exactly 1 winner and 19 rejections.
- **Dependencies:** `Depends on: E1-T2, E1-T4`

#### E5-T2 `[Backend]` Public Venue & Real-Time Slot Matrix APIs (`GET /api/public/venues/[slug]` & `/slots`)
- **Description:** Serve public venue details, active courts, and the real-time IST slot availability matrix merging PostgreSQL bookings, DB pricing rules, and live Redis holds.
- **Technical & Design Specification:** `GET /api/public/venues/[slug]` returns `{ venue, courts }` (`404` if missing/inactive). `GET /api/public/venues/[slug]/slots?date=YYYY-MM-DD&sport=...` validates IST date (rejects past dates with `400 INVALID_DATE`), reads operating hours and `pricing_rules` from DB, batch-reads Redis locks via `MGET`, merges active PG bookings, and returns each slot with `status: 'available' | 'held' | 'booked'` and integer `pricePaise`.
- **Target File Paths:** `apps/web/src/app/api/public/venues/[slug]/route.ts`, `apps/web/src/app/api/public/venues/[slug]/slots/route.ts`, `apps/web/src/lib/availability/slot-matrix.ts`, `apps/web/src/lib/availability/__tests__/slot-matrix.test.ts`
- **Acceptance Criteria:**
  - [ ] Past IST dates return `400 INVALID_DATE`.
  - [ ] Slots reflect live precedence: `booked > held > available`.
  - [ ] Prices and operating hours come 100% from DB `pricing_rules`.
- **Automated Tests Required:** Unit + integration tests verify IST midnight boundaries, Redis hold overlay, and DB-driven pricing.
- **Dependencies:** `Depends on: E4-T4, E5-T1`

#### E5-T3 `[Backend]` Atomic Slot Hold API (`POST /api/bookings/hold`) & Fee Attribution
- **Description:** Acquire the 5-minute Redis slot lock, compute DB-driven court price and platform fee (`0` for direct links/regulars; DB-configured discovery bps for net-new marketplace players), create the `pending_payment` booking, and initiate the payment order.
- **Technical & Design Specification:** 1) Acquire Redis lock -> `409 SLOT_ALREADY_LOCKED` with `retryAfterSeconds` on miss. 2) Read `basePricePaise` from DB `pricing_rules`, check `venue_regulars`, read `marketplace_commission_bps` from `platform_configs` (`0` for `direct_link` or `is_direct_regular = true`). 3) Insert `bookings` (`pending_payment`, `expires_at = NOW() + 5m`, `booking_reference`, 6-digit `check_in_pin`, HMAC `qr_code_secret`). 4) Call `PaymentProvider.createOrder` and store `razorpay_order_id`. 5) On any DB/gateway error, release Redis lock immediately.
- **Target File Paths:** `packages/validators/src/booking.ts`, `apps/web/src/app/api/bookings/hold/route.ts`, `apps/web/src/app/api/bookings/__tests__/hold.test.ts`
- **Acceptance Criteria:**
  - [ ] Returns `{ bookingId, razorpayOrderId, expiresAt }` on success.
  - [ ] Concurrent hold returns `409` with standardized JSON error envelope.
  - [ ] Direct-link and existing regular bookings always compute `platformFeePaise = 0`.
- **Automated Tests Required:** Integration tests verify `409` conflict, `0` fee for regulars, DB commission bps for marketplace, and lock cleanup on failure.
- **Dependencies:** `Depends on: E5-T2`

#### E5-T4 `[Backend]` Orphaned `pending_payment` Expiration Sweeper & Internal Cron Route
- **Description:** Mark abandoned `pending_payment` bookings whose `expires_at` timestamp has passed as `expired` so PostgreSQL's partial unique index releases the slot cleanly.
- **Technical & Design Specification:** Execute `UPDATE bookings SET status = 'expired' WHERE status = 'pending_payment' AND expires_at < NOW() RETURNING id`. Protect cron route with `CRON_SECRET` bearer token.
- **Target File Paths:** `apps/web/src/lib/bookings/expire-holds.ts`, `apps/web/src/app/api/internal/cron/expire-holds/route.ts`, `apps/web/src/lib/bookings/__tests__/expire-holds.test.ts`
- **Acceptance Criteria:**
  - [ ] Expired holds transition to `expired` while active holds and `confirmed` rows remain untouched.
  - [ ] Unauthorized cron calls return `401`.
- **Automated Tests Required:** Integration test confirms an expired hold frees the slot for a brand-new booking without PG `23505`.
- **Dependencies:** `Depends on: E5-T3`

## Epic 6: Razorpay UPI Checkout, Idempotent Webhooks & Double-Entry Ledger

**Goal:** Abstract all Razorpay PG and RazorpayX calls behind `PaymentProvider` for RBI September 2025 compliance, process `payment.captured` webhooks with strict idempotency, record balanced double-entry ledger rows, and dispatch WhatsApp QR tickets.

### User Stories
- US-6.1: As a founder, I want all gateway calls behind `PaymentProvider` so Phase 1 complies with RBI PA rules via Razorpay PG + RazorpayX and can swap to Razorpay Route later without rewriting checkout.
- US-6.2: As a finance lead, I want duplicate Razorpay webhooks to return `200 OK` without duplicating ledger entries so daily reconciliation variance stays `0.00%`.

### Atomic Tasks

#### E6-T1 `[Payments]` `PaymentProvider` Interface, Razorpay PG/RazorpayX Adapter & Mock Provider
- **Description:** Encapsulate order creation, constant-time HMAC-SHA256 webhook signature verification, full refunds, and RazorpayX batch payouts behind `PaymentProvider`.
- **Technical & Design Specification:** Implement `createOrder`, `verifyWebhookSignature` (`crypto.timingSafeEqual`), `initiateRefund`, and `createPayout` using strict integer paise. Switch between `RazorpayProvider` (Test keys in Dev, Live keys in Prod) and `MockPaymentProvider` (unit/E2E tests) via env config. Never import Razorpay SDK in `apps/web`.
- **Target File Paths:** `packages/payments/src/interface.ts`, `packages/payments/src/razorpay-provider.ts`, `packages/payments/src/mock-provider.ts`, `packages/payments/src/index.ts`, `packages/payments/src/__tests__/razorpay-provider.test.ts`
- **Acceptance Criteria:**
  - [ ] Valid HMAC signatures return `true`; tampered payloads or wrong secrets return `false`.
  - [ ] Zero direct Razorpay SDK imports exist outside `packages/payments`.
- **Automated Tests Required:** Vitest tests verify HMAC validation, order/refund/payout payloads, and mock provider parity.
- **Dependencies:** `Depends on: E1-T2, E1-T4`

#### E6-T2 `[Payments]` Append-Only Double-Entry Ledger Service & `venue_regulars` Attribution Engine
- **Description:** Build the atomic double-entry bookkeeping engine enforcing `SUM(debit_paise) === SUM(credit_paise)` on every monetary event and recording permanent 0%-commission regular attribution.
- **Technical & Design Specification:** Validate balanced debits/credits and strictly positive `amount_paise > 0` before inserting into `ledger_entries`. On confirmed online booking: Debit `gateway_receivable` (`totalPricePaise`), Credit `venue_payable` (`totalPricePaise - platformFeePaise`), and if `platformFeePaise > 0` Credit `platform_fee_revenue` (`platformFeePaise`). Upsert `venue_regulars` (`is_direct_regular = true`) whenever `booking_source IN ('direct_link', 'walk_in')`.
- **Target File Paths:** `packages/payments/src/ledger.ts`, `packages/payments/src/__tests__/ledger.test.ts`
- **Acceptance Criteria:**
  - [ ] Unbalanced entry sets throw an error before any SQL executes.
  - [ ] Direct-link and walk-in players are recorded as `is_direct_regular = true` and pay 0% platform fee on all future bookings at that venue.
- **Automated Tests Required:** Unit + integration tests verify balance invariant, positive-only amounts, and repeat-regular 0% fee.
- **Dependencies:** `Depends on: E1-T6, E6-T1`

#### E6-T3 `[Backend/Payments]` Idempotent `POST /api/webhooks/razorpay` Handler
- **Description:** Ingest Razorpay `payment.captured` webhooks, validate HMAC signatures, deduplicate retries via `webhook_events` and `ledger_entries.idempotency_key`, atomically confirm bookings and post ledger entries, and release the Redis lock.
- **Technical & Design Specification:** Read raw body; verify `X-Razorpay-Signature` (`400 INVALID_SIGNATURE` if invalid). Check `idempotency_key = 'rzp_pay_' + payload.payment.id`; if already recorded, log duplicate and return `200 OK` (`{ received: true }`). Inside one PG transaction: insert `webhook_events`, update booking `pending_payment -> confirmed`, post balanced ledger rows, upsert `venue_regulars`. Post-commit: `DEL` Redis lock and trigger async WhatsApp ticket dispatch.
- **Target File Paths:** `apps/web/src/app/api/webhooks/razorpay/route.ts`, `apps/web/src/app/api/webhooks/razorpay/__tests__/webhook.test.ts`
- **Acceptance Criteria:**
  - [ ] Invalid signature returns `400` and mutates zero DB rows.
  - [ ] Replaying the same `payment.captured` event 3 times returns `200 OK` every time with exactly 1 booking confirmation and 1 balanced ledger group.
- **Automated Tests Required:** Integration test replays identical webhooks sequentially and concurrently, asserting `0` duplicate ledger rows and `SUM(debit) === SUM(credit)`.
- **Dependencies:** `Depends on: E5-T3, E6-T2`

#### E6-T4 `[Backend]` Signed HMAC QR Ticket Generator & Pluggable WhatsApp `NotificationProvider`
- **Description:** Generate tamper-proof HMAC-signed QR check-in tickets (plus SVG QR rendering data) and dispatch automated WhatsApp booking confirmations logged in `notification_logs`.
- **Technical & Design Specification:** Sign `{ bookingId, courtId, slotDate, startTime }` with `QR_HMAC_SECRET`. Implement `NotificationProvider` with `MetaWhatsAppCloudAdapter` (Prod) and `MockWhatsAppAdapter` (Dev/Test). Persist every attempt in `notification_logs`.
- **Target File Paths:** `apps/web/src/lib/notifications/qr-ticket.ts`, `apps/web/src/lib/notifications/whatsapp.ts`, `apps/web/src/lib/notifications/__tests__/whatsapp.test.ts`
- **Acceptance Criteria:**
  - [ ] Tampered QR payloads fail HMAC verification.
  - [ ] Every confirmed booking creates a `notification_logs` row with status and external message ID.
- **Automated Tests Required:** Unit tests verify HMAC sign/verify round-trip and mock dispatch logging.
- **Dependencies:** `Depends on: E1-T6, E6-T3`

## Epic 7: Public Branded Venue Booking Web App (`/v/[slug]`)

**Goal:** Deliver a fast, zero-install mobile web booking experience (`/[domain]/v/[slug]`) using React Server Components, local Antigravity visuals, dynamic WhatsApp OpenGraph previews, real-time slot selection, and sub-15-second UPI checkout.

### User Stories
- US-7.1: As a player clicking a venue's WhatsApp bio link, I want rich preview cards, crisp sport imagery, live court availability, and instant UPI checkout so I can book in under 15 seconds.
- US-7.2: As a player, I want an instant confirmation pass with a dynamic QR code and offline 6-digit PIN so I can check in smoothly even on weak mobile signal.

### Atomic Tasks

#### E7-T1 `[UI/Design]` RSC Branded Venue Page (`/v/[slug]`), Hero Banner & WhatsApp OG Metadata
- **Description:** Build the server-rendered branded venue landing page displaying DB-fetched venue info, local Antigravity hero/fallback imagery, and dynamic WhatsApp OpenGraph metadata.
- **Technical & Design Specification:** Design: Full-bleed 3:2 mobile hero card using `resolveAssetByKey(sport.fallbackAssetKey)` with Deep Slate gradient overlay (WCAG >= 4.5:1 contrast), DB-driven locality badge, venue address, and Electric Emerald `0% Direct Booking Fee` badge. `generateMetadata` populates `og:title`, `og:description`, and `og:image` (`/images/og/whatsapp-venue-share.png`). Unknown/inactive slugs call `notFound()`.
- **Target File Paths:** `apps/web/src/app/v/[slug]/page.tsx`, `apps/web/src/components/booking/VenueHero.tsx`
- **Acceptance Criteria:**
  - [ ] SSR HTML contains venue-specific OpenGraph title/description and `/images/og/whatsapp-venue-share.png`.
  - [ ] Zero hardcoded venue names, addresses, or external image URLs.
- **Automated Tests Required:** Route/SSR test validates OG meta tags, `404` on invalid slug, and zero external URLs.
- **Dependencies:** `Depends on: E2-T5, E5-T2`

#### E7-T2 `[UI/Design]` DB-Driven Sport Filter Pills & 7-Day IST Horizontal Date Strip
- **Description:** Build the sticky mobile header controls allowing players to filter by sports actually available at that venue (from DB) and pick any of the next 7 IST dates.
- **Technical & Design Specification:** Design: Horizontal scrollable sport pills rendered strictly from the venue's DB courts/sports (never hardcoded 3-sport list) with local thumbnails, paired with a sticky 7-day `Asia/Kolkata` date strip (`Today`, `Tomorrow`, `Tue 22`, etc.) with Electric Emerald active pill.
- **Target File Paths:** `apps/web/src/components/booking/SportSelector.tsx`, `apps/web/src/components/booking/DateStrip.tsx`
- **Acceptance Criteria:**
  - [ ] Only sports with active courts at that venue appear as filter pills.
  - [ ] Date strip computes dates strictly in `Asia/Kolkata` timezone.
- **Automated Tests Required:** Component tests verify IST date rollover and dynamic sport pill rendering.
- **Dependencies:** `Depends on: E7-T1`

#### E7-T3 `[UI/Design]` Real-Time Court-by-Hour Slot Availability Grid & Empty State
- **Description:** Build the interactive mobile-first court slot grid fetching live availability from `/api/public/venues/[slug]/slots` with clear visual state differentiation and empty-state art.
- **Technical & Design Specification:** Design: Grouped by DB court name + surface tag. Touch-friendly `44px+` slot tiles showing IST time (`6:00 PM`) and tabular rupee price (`formatInrFromPaise(slot.pricePaise)`): Available = Emerald border/surface, Held = Amber pill (`Held`), Booked = Muted Slate disabled strike-through. Loading skeleton shimmer while fetching; `APP_ASSETS.emptyStates.noBookings` when zero slots are available.
- **Target File Paths:** `apps/web/src/components/booking/SlotBookingClient.tsx`, `apps/web/src/components/booking/SlotGrid.tsx`
- **Acceptance Criteria:**
  - [ ] Held and booked slots are visually distinct and non-clickable.
  - [ ] Switching dates or sports re-fetches live availability cleanly.
  - [ ] All displayed prices originate from DB `pricePaise`.
- **Automated Tests Required:** Component tests verify disabled states, rupee formatting, and empty-state rendering.
- **Dependencies:** `Depends on: E7-T2`

#### E7-T4 `[UI/Design]` Mobile Bottom-Sheet UPI Checkout Drawer & 5-Minute Countdown Timer
- **Description:** Build the slide-up mobile checkout drawer handling inline OTP login, `POST /api/bookings/hold`, live 5-minute countdown timer, `409` conflict recovery, and Razorpay UPI Intent trigger.
- **Technical & Design Specification:** Design: Bottom `Sheet` with court/date/time summary, itemized fee breakdown (`Court Fee`, `Platform Fee: ₹0` Emerald badge for direct links, `Total` in `tabular-nums`), embedded `OtpQuickLogin` if signed out, live Amber `04:59` hold countdown synced to `expiresAt`, and full-width Emerald `Pay via UPI` CTA. On `409 SLOT_ALREADY_LOCKED`, show toast with `retryAfterSeconds` and refresh the slot grid.
- **Target File Paths:** `apps/web/src/components/booking/CheckoutDrawer.tsx`
- **Acceptance Criteria:**
  - [ ] Countdown reaching `00:00` disables the Pay button and prompts re-selection.
  - [ ] `409` conflict shows a clear message and refreshes slot states immediately.
  - [ ] Razorpay checkout opens with exact `razorpayOrderId` and `totalPricePaise`.
- **Automated Tests Required:** Component tests cover hold creation, timer expiration, and `409` conflict recovery.
- **Dependencies:** `Depends on: E3-T5, E6-T3, E7-T3`

#### E7-T5 `[UI/Design]` Booking Confirmation Pass (`/bookings/[id]`) with Dynamic SVG QR & 6-Digit PIN
- **Description:** Build the digital booking receipt and entry pass displaying the verified confirmation badge, dynamic SVG QR code, offline 6-digit check-in PIN, and WhatsApp share button.
- **Technical & Design Specification:** Design: High-contrast ticket card featuring `APP_ASSETS.emptyStates.slotConfirmedBadge`, booking reference, DB venue name/address/court/IST time, scannable SVG QR on crisp white quiet-zone container, large `tabular-nums` 6-digit PIN, and `Share Details on WhatsApp` link. Enforce booking-owner/venue-staff access check (`403` for unrelated users).
- **Target File Paths:** `apps/web/src/app/bookings/[id]/page.tsx`, `apps/web/src/components/booking/BookingPassCard.tsx`
- **Acceptance Criteria:**
  - [ ] Confirmed booking renders SVG QR code, 6-digit PIN, and paid amount from DB.
  - [ ] Unrelated authenticated users receive `403`.
- **Automated Tests Required:** Page/component tests verify QR + PIN display and owner-only authorization.
- **Dependencies:** `Depends on: E6-T4, E7-T4`

## Epic 8: Venue OS Live Operations — Receptionist Grid, Walk-In & QR Check-In

**Goal:** Equip venue front-desk staff with a live color-coded schedule grid, 1-tap offline walk-in booking (cash/UPI), and camera QR + 6-digit PIN check-in validation.

### User Stories
- US-8.1: As a receptionist, I want to tap any open cell on the live court grid and log a walk-in booking in under 5 seconds so offline bookings never collide with online checkouts.
- US-8.2: As a receptionist, I want to scan a player's QR code or enter their 6-digit PIN to mark them `checked_in` instantaneously.

### Atomic Tasks

#### E8-T1 `[Backend]` Live Desk Slot Grid API (`GET /api/venue-os/venues/[id]/grid`)
- **Description:** Return the full court-by-hour operational schedule for a venue on a given IST date, merging DB bookings, live Redis holds, customer phones, booking sources, and check-in statuses.
- **Technical & Design Specification:** Restricted to `venue_staff`, `venue_owner`, and `admin` assigned to `venueId`. Returns structured `CourtGridDTO[]` with every hour slot's live state (`available`, `held`, `confirmed`, `checked_in`), `bookingSource`, and `bookingReference`.
- **Target File Paths:** `apps/web/src/app/api/venue-os/venues/[id]/grid/route.ts`, `apps/web/src/app/api/venue-os/venues/[id]/grid/__tests__/grid.test.ts`
- **Acceptance Criteria:**
  - [ ] Returns live Redis holds alongside confirmed/checked-in DB bookings.
  - [ ] Unauthorized roles or other-venue staff receive `403`.
- **Automated Tests Required:** Integration tests verify RBAC, live Redis hold visibility, and court grouping.
- **Dependencies:** `Depends on: E3-T3, E5-T2`

#### E8-T2 `[Backend]` 1-Tap Offline Walk-In Booking API (`POST /api/venue-os/walk-ins`)
- **Description:** Allow front-desk staff to book an open slot offline (Cash or direct UPI) while respecting live online Redis locks, applying 0% platform commission, posting balanced ledger entries, and sending a WhatsApp receipt.
- **Technical & Design Specification:** Acquire Redis lock (`409` if held online). Upsert player by E.164 `customerPhone`. Read `basePricePaise` from DB `pricing_rules`, set `platform_fee_paise = 0`, `booking_source = 'walk_in'`, `status = 'confirmed'`. Upsert `venue_regulars` (`is_direct_regular = true`), post balanced walk-in ledger entries, release Redis lock, and enqueue WhatsApp QR pass.
- **Target File Paths:** `apps/web/src/app/api/venue-os/walk-ins/route.ts`, `apps/web/src/app/api/venue-os/walk-ins/__tests__/walk-ins.test.ts`
- **Acceptance Criteria:**
  - [ ] Walk-in on a slot currently held by an online checkout returns `409`.
  - [ ] `platform_fee_paise` is strictly `0` and player is marked `is_direct_regular = true`.
  - [ ] Balanced ledger entries and `notification_logs` record are created.
- **Automated Tests Required:** Integration tests verify Redis collision `409`, `0` fee, and balanced ledger posting.
- **Dependencies:** `Depends on: E6-T4, E8-T1`

#### E8-T3 `[Backend]` Attendee QR HMAC & 6-Digit PIN Check-In API (`POST /api/venue-os/check-in`)
- **Description:** Validate an arriving player's HMAC-signed QR secret or offline 6-digit PIN for a specific court and transition their booking from `confirmed` to `checked_in`.
- **Technical & Design Specification:** Validate `{ courtId, qrSecret?, pin? }` (at least one required). Verify venue ownership/staff assignment, check HMAC signature or exact 6-digit PIN match against today's IST `confirmed` booking for `courtId`, update `status = 'checked_in'` and `checked_in_at = NOW()`. Return `400` on invalid/already-used codes and `404` if not found.
- **Target File Paths:** `apps/web/src/app/api/venue-os/check-in/route.ts`, `apps/web/src/app/api/venue-os/check-in/__tests__/check-in.test.ts`
- **Acceptance Criteria:**
  - [ ] Valid QR or 6-digit PIN transitions booking to `checked_in` with timestamp.
  - [ ] Tampered HMAC, wrong court, or already checked-in booking returns `400`.
- **Automated Tests Required:** Integration tests cover valid QR, valid PIN, tampered QR, wrong court, and duplicate check-in.
- **Dependencies:** `Depends on: E6-T4, E8-T1`

#### E8-T4 `[UI/Design]` Receptionist Live Court Grid & 1-Tap Walk-In Modal (`/dashboard/grid`)
- **Description:** Build the tablet/mobile receptionist schedule matrix with 10-second live auto-polling and a 1-tap walk-in reservation dialog.
- **Technical & Design Specification:** Design: Sticky IST date selector + `Last synced` pill + manual refresh button. Color-coded court-by-hour matrix: Available (Emerald outline), Online Hold (Amber pulse), Confirmed Online (Deep Slate), Walk-In (Blue-Slate), Checked-In (Solid Emerald with checkmark). Tapping an available cell opens `WalkInDialog` with `+91` phone input, `Cash`/`UPI` toggle, DB-resolved price display, and 1-tap `Confirm Walk-In` button.
- **Target File Paths:** `apps/web/src/app/dashboard/grid/page.tsx`, `apps/web/src/components/venue-os/LiveCourtGrid.tsx`, `apps/web/src/components/venue-os/WalkInDialog.tsx`
- **Acceptance Criteria:**
  - [ ] Grid auto-polls every 10 seconds and updates without losing scroll position.
  - [ ] Staff can log a walk-in in <= 3 taps; grid updates immediately upon `200`.
  - [ ] Tapping a `409`-conflicted slot surfaces a clear toast and refreshes.
- **Automated Tests Required:** Component tests verify color states, walk-in form submission, and `409` handling.
- **Dependencies:** `Depends on: E4-T5, E8-T2`

#### E8-T5 `[UI/Design]` Camera QR Scanner & Offline 6-Digit PIN Keypad UI (`/dashboard/check-in`)
- **Description:** Build the front-desk check-in screen combining a live mobile/tablet camera QR scanner with a large 6-digit PIN keypad fallback.
- **Technical & Design Specification:** Design: DB-driven court selector at top; camera viewfinder with Electric Emerald corner reticle + prominent `Enter 6-Digit PIN` tab for low-light/offline fallback. On success, display full-width Emerald `Verified — Allow Entry` card showing player name, booking ref, court, and slot time; on failure, display Red alert banner with exact error reason.
- **Target File Paths:** `apps/web/src/app/dashboard/check-in/page.tsx`, `apps/web/src/components/venue-os/QrCheckInScanner.tsx`
- **Acceptance Criteria:**
  - [ ] Both QR scan callback and 6-digit PIN submit call `POST /api/venue-os/check-in`.
  - [ ] Success card and error banner render clearly on mobile and tablet screens.
- **Automated Tests Required:** Component tests verify PIN submission flow, court selection, and success/error states.
- **Dependencies:** `Depends on: E8-T3, E8-T4`

## Epic 9: Cancellation, 100% Full-Refund Engine & T+1 Settlement Dashboard

**Goal:** Guarantee 100% full refunds (zero retained platform fee) with append-only offset ledger postings, automated T+1 RazorpayX batch payouts, and a transparent owner settlement portal.

### User Stories
- US-9.1: As a player or venue owner, I want qualifying or venue-initiated cancellations to refund 100% of court + platform fees automatically so trust is never broken.
- US-9.2: As a venue owner, I want a T+1 settlement portal showing net payable balance, 0% direct revenue vs. 8% marketplace fee audit, and payout statuses.

### Atomic Tasks

#### E9-T1 `[Backend/Payments]` 100% Full-Refund Cancellation API (`POST /api/bookings/[id]/cancel`) & Offset Ledger
- **Description:** Implement player self-service cancellation (within DB-configured cutoff window) and venue-initiated emergency cancellation (anytime), issuing a 100% full refund with zero retained platform fee and balancing offset ledger rows.
- **Technical & Design Specification:** Read cutoff window from venue/DB `platform_configs` (`default_cancellation_cutoff_minutes`). Compute `amountRefundedPaise = booking.total_price_paise` (100% base + 100% platform fee). Inside a PG transaction: set `status = 'cancelled'`, post append-only balancing offset `ledger_entries` with `idempotency_key = 'refund_' + booking.id`. Trigger `PaymentProvider.initiateRefund`.
- **Target File Paths:** `apps/web/src/app/api/bookings/[id]/cancel/route.ts`, `packages/payments/src/refunds.ts`, `apps/web/src/app/api/bookings/[id]/cancel/__tests__/cancel.test.ts`
- **Acceptance Criteria:**
  - [ ] 100% of `total_price_paise` (including any platform fee) is refunded — zero retained fee.
  - [ ] Ledger remains balanced (`SUM(debit) === SUM(credit)`) and cancelled slot becomes immediately re-bookable.
  - [ ] Player cancellations past DB cutoff return `400 CANCELLATION_WINDOW_CLOSED`, while venue owners can still trigger emergency cancellation.
- **Automated Tests Required:** Integration tests verify 100% refund math, offset ledger balance, cutoff enforcement, and slot re-bookability.
- **Dependencies:** `Depends on: E6-T3`

#### E9-T2 `[Payments]` T+1 RazorpayX Batch Payout Job & Idempotent Settlement Ledger Posting
- **Description:** Compute each venue's unsettled `venue_payable` balance strictly from `ledger_entries`, initiate T+1 batch payouts via `PaymentProvider.createPayout` (RazorpayX), and post balancing settlement ledger entries.
- **Technical & Design Specification:** Query `SUM(credits) - SUM(debits)` on each venue's `venue_payable` account for eligible T+1 bookings. Create `venue_settlements` record (`payout_reference`), call `PaymentProvider.createPayout`, and post balancing settlement ledger entries with `idempotency_key = 'settle_' + payout_reference`. Protect cron route with `CRON_SECRET`.
- **Target File Paths:** `apps/web/src/lib/settlements/t1-payout.ts`, `apps/web/src/app/api/internal/cron/settlements/route.ts`, `apps/web/src/lib/settlements/__tests__/t1-payout.test.ts`
- **Acceptance Criteria:**
  - [ ] Payout amount matches ledger sum to the exact paise (`0` variance).
  - [ ] Re-running the settlement job for the same `payout_reference` is strictly idempotent.
- **Automated Tests Required:** Integration tests verify exact paise payout calculation, idempotent re-runs, and failed-payout status handling.
- **Dependencies:** `Depends on: E9-T1`

#### E9-T3 `[Backend]` Venue Settlements History & Live Balance API (`GET /api/venue-os/venues/[id]/settlements`)
- **Description:** Expose cursor-paginated settlement history, live `ledgerBalancePaise`, and direct-link (0% fee) vs. marketplace revenue totals strictly to `venue_owner` and `admin`.
- **Technical & Design Specification:** Support `cursor` and `limit` query params. Compute KPIs directly from PostgreSQL `ledger_entries` and `bookings` (zero hardcoded numbers). Reject `venue_staff` and `player` with `403`.
- **Target File Paths:** `apps/web/src/app/api/venue-os/venues/[id]/settlements/route.ts`, `apps/web/src/app/api/venue-os/venues/[id]/settlements/__tests__/settlements.test.ts`
- **Acceptance Criteria:**
  - [ ] Returns `{ settlements, ledgerBalancePaise, summary }` in exact integer paise.
  - [ ] `venue_staff` receives `403 Forbidden`.
- **Automated Tests Required:** Integration tests verify RBAC, cursor pagination, and ledger sum accuracy.
- **Dependencies:** `Depends on: E9-T2`

#### E9-T4 `[UI/Design]` Player Self-Service Cancellation Dialog & Instant Refund Receipt UI
- **Description:** Add a clear self-service cancellation modal on `/bookings/[id]` displaying the guaranteed 100% refund amount and post-cancellation receipt badge.
- **Technical & Design Specification:** Design: Accessible `Dialog` showing `'100% Full Refund (₹X — ₹0 Fee Retained)'` derived from DB `totalPricePaise`, cutoff notice, loading state during `POST /api/bookings/[id]/cancel`, and updated `Cancelled & Refunded` badge showing `refundId`.
- **Target File Paths:** `apps/web/src/components/booking/CancelBookingDialog.tsx`
- **Acceptance Criteria:**
  - [ ] Displays exact 100% refund amount formatted from integer paise.
  - [ ] Updates booking pass UI immediately to `Cancelled & Refunded` on success.
- **Automated Tests Required:** Component tests verify refund display, loading/error states, and post-cancel status update.
- **Dependencies:** `Depends on: E7-T5, E9-T1`

#### E9-T5 `[UI/Design]` Venue Owner T+1 Settlement & Commission Audit Portal (`/dashboard/settlements`)
- **Description:** Build the venue owner financial portal displaying net payable balance, 0% direct-link gross revenue, marketplace commission audit, refunds, and paginated T+1 payout history.
- **Technical & Design Specification:** Design: 4 top KPI cards in `tabular-nums` (`Net Payable Balance`, `0% Direct-Link Revenue`, `Marketplace Revenue & Commission`, `Total Refunds`) + responsive settlement table with status badges (`Settled` Emerald, `Processing` Amber, `Failed` Red) and cursor `Load More` button. All figures fetched live from `/api/venue-os/venues/[id]/settlements`.
- **Target File Paths:** `apps/web/src/app/dashboard/settlements/page.tsx`, `apps/web/src/components/venue-os/SettlementSummaryCards.tsx`, `apps/web/src/components/venue-os/SettlementHistoryTable.tsx`
- **Acceptance Criteria:**
  - [ ] All currency values render via `formatInrFromPaise` with zero hardcoded KPIs.
  - [ ] Status badges and cursor pagination work cleanly on mobile and desktop.
- **Automated Tests Required:** Component tests verify KPI rendering, status badges, and pagination trigger.
- **Dependencies:** `Depends on: E4-T5, E9-T3`

## Epic 10: Concurrency, Ledger Integrity & End-to-End Verification Suite

**Goal:** Prove mathematically and end-to-end that Phase 1 upholds zero double-bookings under 50-way concurrent load, zero ledger imbalance across all financial flows, and a clean mobile booking-to-QR-check-in journey.

### User Stories
- US-10.1: As a launch lead, I want automated 50-thread concurrency and global ledger invariant tests so we can onboard pilot venues with 100% confidence.
- US-10.2: As a QA engineer, I want Playwright E2E tests covering booking, walk-in collision, cancellation, and QR check-in before every production deploy.

### Atomic Tasks

#### E10-T1 `[QA]` 50-Concurrent-Request Slot Race Condition Test Suite (Vitest)
- **Description:** Stress-test the slot-locking engine with 50 simultaneous users competing for the exact same court slot, plus a direct PostgreSQL race bypassing Redis.
- **Technical & Design Specification:** Fire 50 parallel `POST /api/bookings/hold` requests (`Promise.all`) against Dev/Test DB + Redis. Assert: exactly `1` returns `200`/`201`, exactly `49` return `409 SLOT_ALREADY_LOCKED`, and DB holds exactly `1` active booking. Also fire 10 direct concurrent SQL inserts bypassing Redis to prove `unique_active_court_slot` blocks double insertion.
- **Target File Paths:** `apps/web/src/__tests__/concurrency/slot-race.test.ts`
- **Acceptance Criteria:**
  - [ ] 50-way race yields exactly 1 winner and 49 `409` conflicts across 3 consecutive runs.
  - [ ] Direct DB race yields exactly 1 inserted row and 9 PG `23505` rejections.
- **Automated Tests Required:** `pnpm test` executes and passes the concurrency suite with zero flakiness.
- **Dependencies:** `Depends on: E5-T3, E6-T3, E8-T2`

#### E10-T2 `[QA]` Global Double-Entry Ledger, Regulars & Zero-Fee Refund Invariant Suite
- **Description:** Audit the entire financial engine across a mixed sequence of direct bookings, marketplace bookings, walk-ins, duplicate webhooks, 100% refunds, and T+1 settlements.
- **Technical & Design Specification:** Assert across every `transaction_group_id` and globally on `ledger_entries`: `SUM(debit_paise) - SUM(credit_paise) === 0`, zero non-integer or `<= 0` entries, zero retained platform fee on refunded bookings, and `0` platform fee on repeat bookings by `venue_regulars`.
- **Target File Paths:** `packages/payments/src/__tests__/ledger-invariants.test.ts`
- **Acceptance Criteria:**
  - [ ] Global and per-transaction ledger variance equals exactly `0` paise.
  - [ ] All financial invariants pass after full mixed lifecycle execution.
- **Automated Tests Required:** `pnpm --filter @repo/payments test` passes with zero variance.
- **Dependencies:** `Depends on: E9-T2`

#### E10-T3 `[QA]` Playwright E2E: Branded Booking (`/v/[slug]`) → Mocked UPI → QR Check-In
- **Description:** Verify the complete player-to-receptionist golden path end-to-end on a mobile viewport against the Dev DB.
- **Technical & Design Specification:** On `390x844` viewport: open seeded `/v/smash-arena-gachibowli`, assert all local WebP images return `200` and zero external stock domains are requested, select tomorrow's 18:00 IST slot, complete inline mocked OTP, fire mocked Razorpay `payment.captured` webhook, read QR/PIN on `/bookings/[id]`, sign in as `venue_staff` on `/dashboard/check-in`, validate check-in, and assert status becomes `checked_in`.
- **Target File Paths:** `apps/web/playwright.config.ts`, `apps/web/e2e/direct-booking-to-checkin.spec.ts`
- **Acceptance Criteria:**
  - [ ] Full E2E booking-to-check-in flow passes without manual intervention.
  - [ ] Zero external image requests or console errors during test run.
- **Automated Tests Required:** `pnpm --filter web test:e2e` exits `0`.
- **Dependencies:** `Depends on: E7-T5, E8-T5, E10-T1, E10-T2`

#### E10-T4 `[QA]` Playwright E2E: Walk-In Collision, 100% Refund & Full Monorepo Gate
- **Description:** Verify front-desk walk-in collision prevention, player 100% self-service cancellation refund, and the final full-monorepo verification gate.
- **Technical & Design Specification:** Staff logs 1-tap walk-in on `/dashboard/grid` -> player opens `/v/[slug]` and sees slot disabled as `Booked`. Player cancels another confirmed booking on `/bookings/[id]` -> sees `100% Refunded` receipt and slot re-opens as `Available`.
- **Target File Paths:** `apps/web/e2e/walkin-and-cancellation.spec.ts`
- **Acceptance Criteria:**
  - [ ] Walk-in immediately blocks public booking on the same slot.
  - [ ] Cancellation refunds 100% and re-opens the slot.
  - [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm --filter web test:e2e` exits `0`.
- **Automated Tests Required:** Full CI gate passes cleanly.
- **Dependencies:** `Depends on: E9-T4, E9-T5, E10-T3`
