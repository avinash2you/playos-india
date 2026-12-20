# PlayOS India — V2 Pan-India Upgrade, Admin Control, Competitor Parity & Native Mobile Backlog

**Repository:** `avinash2you/playos-india`  
**Design Reference:** `docs/DESIGN_MOTION_SPEC.md` (Duet-grade aurora morphing headers, staggered OTP wave -> orbiting petal loader -> starburst verified badge, 60fps spring physics)  
**Scope:** Pan-India Admin-Controlled Launch + Full Competitor Parity (Playo / Hudle / KheloMore / TurfTown) + Anti-Scam Moat + Native Expo iOS/Android App.

## V2 Epic Overview (Epics 11–16 — 22 Atomic Tasks)

| Epic | Title | Tasks | Focus |
| :--- | :--- | :--- | :--- |
| Epic 11 | Pan-India DB Foundation, Venue Approval Workflow & Dev Polish | 4 tasks | Pan-India V2 |
| Epic 12 | Pan-India Platform Admin Control Panel (`/admin`) | 4 tasks | Pan-India V2 |
| Epic 13 | Signature Motion System & Complete Consumer + Venue OS Web Redesign | 4 tasks | Pan-India V2 |
| Epic 14 | Social Play & Anti-Scam Moat (Open Games Escrow, Match Chat, Sub Radar & Show-Up Guarantee) | 3 tasks | Pan-India V2 |
| Epic 15 | Player Retention: Verified Elo Ratings, Leaderboards, Passes & Tournaments | 3 tasks | Pan-India V2 |
| Epic 16 | Native Mobile App (`apps/mobile` — Expo React Native iOS & Android) | 4 tasks | Pan-India V2 |

## Epic 11: Pan-India DB Foundation, Venue Approval Workflow & Dev Polish

**Goal:** Remove all regional lock-ins, commit Drizzle migration journal, fix local Dev OTP visibility, finish remaining Epic 10 QA gates, and add database support for Admin Venue Approval (`pending_approval -> approved/rejected`), Venue Amenities/Reviews, Open Games Escrow, Elo Ratings, and Passes.

### User Stories
- US-11.1: As a developer, I want `pnpm db:migrate:dev` and `pnpm db:migrate:prod` to work out of the box and Dev OTPs to print cleanly in local console so onboarding takes 1 minute.
- US-11.2: As a platform admin, I want every newly submitted venue to enter `pending_approval` status so no unverified venue ever goes live publicly without my approval.
- US-11.3: As a product architect, I want pan-India database tables for venue amenities, verified reviews, open hosted games, escrow splits, Elo ratings, and passes so every competitor feature is 100% DB-driven.

### Atomic Tasks

#### E11-T1 `[DB/Infra]` Commit Drizzle `meta/_journal.json`, Fix Seed Exit & Dev OTP Console Output
- **Description:** Fix three live developer-experience bugs discovered during local testing: commit Drizzle's migration journal so `drizzle-kit migrate` never fails with missing `_journal.json`, close the Postgres pool cleanly at the end of seed scripts so they exit with code `0`, and print the 6-digit OTP in `ConsoleOtpProvider` strictly when `APP_ENV=development`.
- **UI Behaviour, Design & Motion Feel:** N/A (Developer ergonomics & backend runtime). Dev console logs `[ConsoleOtpProvider] Dispatched OTP to +91XXXX**XX | OTP: 123456 (TTL 300s)` strictly in non-production development mode.
- **Backend, API & DB Work:** Add `packages/db/migrations/meta/_journal.json` synced with all `.sql` migrations. Ensure `seed-dev.ts` and `seed-prod-reference.ts` call `await closeDb()` in `finally` blocks. Keep `ConsoleOtpProvider` throwing an error if `APP_ENV=production` or `NODE_ENV=production`.
- **Target File Paths:** `packages/db/migrations/meta/_journal.json`, `packages/db/src/seed-dev.ts`, `packages/db/src/seed-prod-reference.ts`, `apps/web/src/lib/auth/otp-provider.ts`
- **Acceptance Criteria:**
  - [ ] `pnpm db:migrate:dev` succeeds on a clean Supabase Dev DB with zero manual scripts.
  - [ ] `pnpm db:seed:dev` prints summary and exits cleanly with status `0` (does not hang).
  - [ ] Local dev OTP prints in terminal in `development` mode and remains blocked in `production`.
- **Automated Tests Required:** Vitest tests verify `ConsoleOtpProvider` throws in production and logs OTP in development; migration journal test verifies every `.sql` file is indexed in `_journal.json`.
- **Dependencies:** `None`

#### E11-T2 `[DB/Backend]` Add Venue Approval Workflow, Amenities & Reviews Schema (`0003_pan_india_approval_and_discovery.sql`)
- **Description:** Extend `venues` with an admin-controlled approval lifecycle (`approval_status`: `pending_approval | approved | rejected | suspended`, `approval_notes`, `approved_by`, `approved_at`), venue amenities (`venue_amenities`), gallery images (`venue_images`), and verified post-booking `venue_reviews`.
- **UI Behaviour, Design & Motion Feel:** Enables public discovery to show only `approval_status = 'approved' AND is_active = true` venues, along with verified star ratings, review counts, and amenity chips (Floodlights, Parking, AC, Drinking Water, Washrooms, Equipment Rental).
- **Backend, API & DB Work:** Create migration `0003_pan_india_approval_and_discovery.sql` and update `_journal.json`. Update `POST /api/venue-os/venues` so newly onboarded venues default to `approval_status = 'pending_approval'`. Update `GET /api/public/venues/[slug]` to return `404` for unapproved venues (unless previewed by owner/admin). Seed 5 Dev venues as `approved` with amenities and sample reviews.
- **Target File Paths:** `packages/db/src/schema/venues.ts`, `packages/db/src/schema/reviews.ts`, `packages/db/migrations/0003_pan_india_approval_and_discovery.sql`, `packages/db/migrations/meta/_journal.json`, `packages/validators/src/admin.ts`
- **Acceptance Criteria:**
  - [ ] Newly onboarded venues start in `pending_approval` and are hidden from public `/v/[slug]` and discovery APIs until Admin approves them.
  - [ ] Existing seeded Dev venues are marked `approved` with amenities.
  - [ ] Migration applies cleanly to both Dev and Prod DB.
- **Automated Tests Required:** Integration test verifies a `pending_approval` venue returns `404` publicly and `200` once approved by Admin.
- **Dependencies:** `Depends on: E11-T1`

#### E11-T3 `[DB/Backend]` Add Open Games Escrow, Match Chat, Elo Ratings, Passes & Tournaments Schema (`0004_social_play_and_moat.sql`)
- **Description:** Add all database tables needed for competitor parity and PlayOS's anti-scam moat: `open_games`, `open_game_participants`, `match_chat_messages`, `sub_radar_alerts`, `player_wallets`, `player_elo_ratings`, `match_results`, `passes_catalog`, `user_passes`, `tournaments`, and `tournament_registrations`.
- **UI Behaviour, Design & Motion Feel:** Powers Open Games Lobby, Escrow Split-Pay status chips, Match Chat, Emergency Sub Radar, Verified Elo Badges, Off-Peak Passes, and Tournament Brackets without any hardcoded data.
- **Backend, API & DB Work:** All monetary columns (`per_player_paise`, `escrow_amount_paise`, `wallet_balance_paise`, `pass_price_paise`, `entry_fee_paise`) MUST be strict integer paise (`> 0` or `>= 0` CHECK constraints). Link `open_games.booking_id` to a confirmed `bookings.id` (Verified Host Model). Link `player_wallets` transactions into `ledger_entries`.
- **Target File Paths:** `packages/db/src/schema/open-games.ts`, `packages/db/src/schema/elo.ts`, `packages/db/src/schema/passes.ts`, `packages/db/src/schema/tournaments.ts`, `packages/db/migrations/0004_social_play_and_moat.sql`, `packages/db/migrations/meta/_journal.json`
- **Acceptance Criteria:**
  - [ ] Migration `0004_social_play_and_moat.sql` applies cleanly with zero `FLOAT`/`DECIMAL` money columns.
  - [ ] Foreign keys enforce that every `open_game` is tied to a real confirmed `booking_id`.
- **Automated Tests Required:** Schema migration & constraint tests pass on PostgreSQL.
- **Dependencies:** `Depends on: E11-T2`

#### E11-T4 `[QA]` Complete Remaining Epic 10 Verification Gates (`E10-T2`, `E10-T3`, `E10-T4`)
- **Description:** Finish and merge the remaining open Epic 10 QA issues (`#58`, `#59`, `#60`, `#10`) so the entire Phase 1 concurrency, ledger balance, and Playwright E2E baseline is 100% green before V2 UI/Mobile work.
- **UI Behaviour, Design & Motion Feel:** Playwright runs on mobile viewport (`390x844`) verifying real rendered screens, zero console errors, and zero external image requests.
- **Backend, API & DB Work:** Global ledger invariant suite asserts `SUM(debit_paise) - SUM(credit_paise) === 0` across bookings, duplicate webhooks, 100% refunds, and T+1 settlements.
- **Target File Paths:** `packages/payments/src/__tests__/ledger-invariants.test.ts`, `apps/web/playwright.config.ts`, `apps/web/e2e/direct-booking-to-checkin.spec.ts`, `apps/web/e2e/walkin-and-cancellation.spec.ts`
- **Acceptance Criteria:**
  - [ ] Issues `#58`, `#59`, `#60`, and `#10` are closed with passing CI.
  - [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm --filter @playos/web test:e2e` exits `0`.
- **Automated Tests Required:** All Vitest + Playwright suites pass cleanly in CI.
- **Dependencies:** `Depends on: E11-T1`

## Epic 12: Pan-India Platform Admin Control Panel (`/admin`)

**Goal:** Give Platform Admins complete operational control over where PlayOS India launches (any Indian city/locality), which sports and rules are active, and which venues are approved to go live—zero code changes required for pan-India expansion.

### User Stories
- US-12.1: As a platform admin, I want to add, edit, and toggle any Indian city and locality live/paused with map coordinates and service radius so we control national expansion dynamically.
- US-12.2: As a platform admin, I want a Venue Approval Queue where I inspect submitted venues (address, courts, UPI/bank details) and click Approve or Reject with a reason before they appear to players.
- US-12.3: As a platform admin, I want to manage active sports, platform commission %, hold TTL, cancellation cutoff, and Show-Up Guarantee credit from `/admin`.

### Atomic Tasks

#### E12-T1 `[Backend/Admin]` Admin APIs: Pan-India Cities, Localities & Sports Catalog CRUD (`/api/admin/regions`, `/api/admin/sports`)
- **Description:** Build admin-only REST endpoints to create, update, and activate/deactivate any Indian city, PostGIS locality (name, slug, lat, lng, serviceRadiusMeters), and sport in `sports_catalog`.
- **UI Behaviour, Design & Motion Feel:** Powers instant toggle switches and 'Launch New City / Area' modals in `/admin/regions` and `/admin/sports`.
- **Backend, API & DB Work:** Enforce `requireRole(['admin'])` (`403` for `player`, `venue_staff`, `venue_owner`). Validate slugs, coordinates (`lat` 6–38, `lng` 68–98 for India), and positive `serviceRadiusMeters`. Persist PostGIS `ST_SetSRID(ST_MakePoint(lng, lat), 4326)`.
- **Target File Paths:** `apps/web/src/app/api/admin/cities/route.ts`, `apps/web/src/app/api/admin/localities/route.ts`, `apps/web/src/app/api/admin/sports/route.ts`, `apps/web/src/app/api/admin/__tests__/regions.test.ts`
- **Acceptance Criteria:**
  - [ ] Admin can launch Bengaluru / Mumbai / Delhi / Visakhapatnam + localities via API and they immediately appear in `GET /api/public/config`.
  - [ ] Deactivating a locality immediately hides it from new onboarding without deleting historical data.
  - [ ] Non-admin roles receive `403`.
- **Automated Tests Required:** Integration tests verify full CRUD, RBAC enforcement, and immediate reflection in `/api/public/config`.
- **Dependencies:** `Depends on: E11-T2`

#### E12-T2 `[Backend/Admin]` Admin APIs: Venue Approval Queue (`Approve` / `Reject` / `Suspend`) & Platform Configs
- **Description:** Build admin endpoints to list venues by `approval_status`, approve/reject/suspend a venue with audit notes, update `platform_configs` (commission bps, hold TTL, cancellation cutoff, Show-Up Guarantee credit), and promote/demote user roles (`player`, `venue_owner`, `venue_staff`, `admin`).
- **UI Behaviour, Design & Motion Feel:** Powers the `/admin/venues` Approval Queue cards, `/admin/settings` live config form, and `/admin/users` role manager.
- **Backend, API & DB Work:** `POST /api/admin/venues/[id]/decision` accepts `{ decision: 'approved' | 'rejected' | 'suspended', notes? }`, records `approved_by` and `approved_at`, and sends a notification to the venue owner. `PATCH /api/admin/configs` validates integer bounds (e.g., `marketplace_commission_bps` 0–3000).
- **Target File Paths:** `apps/web/src/app/api/admin/venues/route.ts`, `apps/web/src/app/api/admin/venues/[id]/decision/route.ts`, `apps/web/src/app/api/admin/configs/route.ts`, `apps/web/src/app/api/admin/users/route.ts`, `apps/web/src/app/api/admin/__tests__/approval.test.ts`
- **Acceptance Criteria:**
  - [ ] Approving a `pending_approval` venue immediately makes `/v/[slug]` and discovery listing return `200`.
  - [ ] Rejecting a venue stores `approval_notes` and keeps it hidden from players.
  - [ ] Updating `platform_configs` updates live fee/TTL calculations without server restart.
- **Automated Tests Required:** Integration tests cover approval lifecycle, rejection notes, config validation, and RBAC.
- **Dependencies:** `Depends on: E12-T1`

#### E12-T3 `[UI/Design/Admin/Motion]` Admin Control Panel Shell (`/admin`) & Venue Approval Queue UI
- **Description:** Build the sleek Deep Slate + Electric Emerald Platform Admin Command Center with live KPIs (Active Cities, Live Venues, Pending Approvals, Today's GMV, Ledger Variance `₹0.00`) and the interactive Venue Approval Queue.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: Animated dark aurora header band, floating curved KPI cards with staggered spring entry (`35ms`), segmented filter pills (`Pending Review`, `Approved`, `Rejected`, `Suspended`) with animated sliding indicator (`layoutId`). Each pending venue card shows locality, court count, UPI ID, owner phone, and tactile Emerald `Approve` + Coral `Reject` (with reason modal) buttons with smooth exit animation on decision.
- **Backend, API & DB Work:** Protected strictly by `admin` role in middleware + server layout. Calls `GET /api/admin/venues` and `POST /api/admin/venues/[id]/decision`.
- **Target File Paths:** `apps/web/src/app/admin/layout.tsx`, `apps/web/src/app/admin/page.tsx`, `apps/web/src/app/admin/venues/page.tsx`, `apps/web/src/components/admin/AdminNav.tsx`, `apps/web/src/components/admin/VenueApprovalQueue.tsx`
- **Acceptance Criteria:**
  - [ ] Non-admin users visiting `/admin` are redirected cleanly with zero data leak.
  - [ ] Clicking `Approve` transitions the venue smoothly out of `Pending Review` into `Approved` and updates KPI counts.
- **Automated Tests Required:** Component + route tests verify RBAC redirect, tab filtering, and approve/reject mutations.
- **Dependencies:** `Depends on: E12-T2`

#### E12-T4 `[UI/Design/Admin/Motion]` Admin Pan-India City/Locality Launch Manager, Sports & Config UI (`/admin/regions`, `/admin/settings`)
- **Description:** Build the Admin UI to launch any Indian city & locality live, add/toggle sports, manage user roles, and tune platform business configs.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: City accordion cards with animated live/paused toggle switches (Emerald pulse dot when live), `+ Launch New City` and `+ Add Locality` bottom-sheet/dialog forms with coordinate inputs, and a clean Settings grid for Commission %, Hold TTL, Cancellation Cutoff, and Show-Up Guarantee credit (`₹150`).
- **Backend, API & DB Work:** Wires directly to `/api/admin/cities`, `/api/admin/localities`, `/api/admin/sports`, `/api/admin/configs`, and `/api/admin/users`.
- **Target File Paths:** `apps/web/src/app/admin/regions/page.tsx`, `apps/web/src/app/admin/settings/page.tsx`, `apps/web/src/components/admin/RegionLaunchManager.tsx`, `apps/web/src/components/admin/PlatformConfigEditor.tsx`
- **Acceptance Criteria:**
  - [ ] Admin can add a new city (e.g., `Bengaluru` -> `Indiranagar`) in under 15 seconds and see it immediately appear in the public city selector.
  - [ ] Toggling a city or sport off updates DB and UI optimistically with rollback on error.
- **Automated Tests Required:** Component tests verify city/locality creation, toggle persistence, and config validation.
- **Dependencies:** `Depends on: E12-T3`

## Epic 13: Signature Motion System & Complete Consumer + Venue OS Web Redesign

**Goal:** Transform the basic web interface into a flagship, animation-rich consumer product matching the attached Duet reference videos (aurora morphing headers, OTP wave -> orbiting petal loader -> starburst verified badge) with a complete Pan-India Discovery Home (`/`), rich Venue pages, Player `My Bookings` wallet, and unified navigation.

### User Stories
- US-13.1: As a player opening PlayOS India, I want a stunning, fluid home screen where I pick my city/area, filter by sport/price/amenities, and browse Admin-approved venues with live availability and instant booking.
- US-13.2: As a player logging in via OTP, I want the exact fluid motion experience—morphing aurora header, wave-entering OTP pills, orbiting petal spinner while verifying, shake on wrong code, and a blooming emerald verified badge on success.
- US-13.3: As a player, I want a `My Bookings` hub (`/my-bookings`) to view upcoming/past games, open my QR pass anytime, or cancel for an instant 100% refund.

### Atomic Tasks

#### E13-T1 `[UI/Design/Motion]` Install `framer-motion` & Build Signature Motion Primitives (`AuroraHeader`, `AnimatedOtpFlow`, `SpringSheet`)
- **Description:** Build the shared motion component library implementing the exact visual choreography from `docs/DESIGN_MOTION_SPEC.md` and the reference videos.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: 1) `AuroraHeader`: full-bleed dark slate + drifting emerald/cyan/indigo gradient mesh with curved overlapping bottom sheet (`28px` radius) that smoothly morphs height/hue on mode switch. 2) `AnimatedOtpFlow`: 6 staggered wave-entry OTP boxes -> odometer digit flip on keystroke -> on 6th digit, boxes physically morph (`layoutId`) into 6 orbiting rounded pill petals (`Checking your code`) -> on error, snap back with 3-cycle damped horizontal shake + red pulse (`Let's try again`) -> on success, petals converge and bloom into a scalloped Emerald verified badge with animated SVG checkmark draw (`You're verified!`). Respects `prefers-reduced-motion`.
- **Backend, API & DB Work:** Pure client UI primitives accepting async `onVerify(code): Promise<boolean>` callback so both `/login` and `CheckoutDrawer` reuse identical choreography.
- **Target File Paths:** `packages/ui/package.json`, `packages/ui/src/motion/presets.ts`, `packages/ui/src/motion/AuroraHeader.tsx`, `packages/ui/src/motion/AnimatedOtpFlow.tsx`, `packages/ui/src/motion/SpringSheet.tsx`, `packages/ui/src/motion/__tests__/animated-otp.test.tsx`
- **Acceptance Criteria:**
  - [ ] Login page (`/login`) and inline checkout OTP both use `AnimatedOtpFlow`.
  - [ ] Wrong OTP triggers horizontal shake + error subtitle; valid OTP plays orbiting-petal -> starburst verified badge transition smoothly at 60fps.
- **Automated Tests Required:** Vitest + Testing Library verifies idle -> checking -> error-reset and idle -> checking -> verified state transitions.
- **Dependencies:** `Depends on: E11-T1`

#### E13-T2 `[Backend]` Public Pan-India Discovery & Player Bookings APIs (`GET /api/public/venues`, `GET /api/bookings/me`)
- **Description:** Build the pan-India venue discovery search API (filtering strictly Admin-approved venues by city, locality, sport, maxPricePaise, amenity, search query, and optional lat/lng PostGIS distance sort) plus `GET /api/bookings/me` for the player's ticket wallet and verified post-check-in review submission.
- **UI Behaviour, Design & Motion Feel:** Feeds the Home discovery grid, starting-price chips, distance badges (`1.8 km away`), rating stars, and `/my-bookings` upcoming/past/cancelled tabs.
- **Backend, API & DB Work:** `GET /api/public/venues` filters `approval_status = 'approved' AND is_active = true`, joins `sports_catalog`, `serviceable_localities`, min `pricing_rules.price_paise`, `venue_amenities`, and avg rating from `venue_reviews`. `POST /api/public/venues/[slug]/reviews` requires a `checked_in` booking at that venue (verified player reviews only).
- **Target File Paths:** `apps/web/src/app/api/public/venues/route.ts`, `apps/web/src/app/api/bookings/me/route.ts`, `apps/web/src/app/api/public/venues/[slug]/reviews/route.ts`, `apps/web/src/app/api/public/venues/__tests__/discovery.test.ts`
- **Acceptance Criteria:**
  - [ ] Discovery API never leaks `pending_approval` or `rejected` venues.
  - [ ] Supports filtering by any Admin-enabled city, locality, sport, amenity, and price range from DB.
  - [ ] `GET /api/bookings/me` returns only the authenticated player's bookings sorted by date.
- **Automated Tests Required:** Integration tests verify approval filtering, PostGIS distance ordering, and verified-only review guard.
- **Dependencies:** `Depends on: E11-T2`

#### E13-T3 `[UI/Design/Motion]` Build Complete Consumer Home & Pan-India Discovery App (`/`) + Unified App Shell
- **Description:** Replace the 7-line `/` stub with a flagship, animated consumer sports discovery experience and unified navigation connecting Home (`/`), Open Games (`/games`), My Bookings (`/my-bookings`), Venue OS (`/dashboard/grid`), and Admin (`/admin`).
- **UI Behaviour, Design & Motion Feel:** Design & Motion: Top `AuroraHeader` with animated City/Locality selector pill (loaded from DB `/api/public/config`), glassmorphic search bar, horizontal Sport Category cards (local `APP_ASSETS.sports.*` with tactile scale press), filter chips (Amenities, Price, Near Me), and staggered spring-animated `VenueDiscoveryCard` grid showing local 3:2 venue imagery, star rating, locality, starting price (`From ₹450/hr`), `0% Direct Fee` badge, and 1-tap `Book Now` CTA. Sticky mobile bottom navigation bar (`Explore`, `Play`, `Bookings`, `Profile/Partner`).
- **Backend, API & DB Work:** Server Component fetches initial active regions, sports, and approved venues from PostgreSQL; client handles live filtering against `GET /api/public/venues`.
- **Target File Paths:** `apps/web/src/app/page.tsx`, `apps/web/src/components/home/DiscoveryHomeClient.tsx`, `apps/web/src/components/home/VenueDiscoveryCard.tsx`, `apps/web/src/components/navigation/AppHeader.tsx`, `apps/web/src/components/navigation/MobileBottomNav.tsx`
- **Acceptance Criteria:**
  - [ ] `/` renders a complete, visually polished discovery experience with zero placeholder text.
  - [ ] Switching cities/localities/sports updates the venue grid smoothly with zero hardcoded lists.
  - [ ] Navigation provides 1-tap access to `/my-bookings`, `/login`, `/dashboard/grid` (for owners/staff), and `/admin` (for admins).
- **Automated Tests Required:** Component + SSR tests verify zero hardcoded venues/cities, filter requests, and role-aware nav links.
- **Dependencies:** `Depends on: E13-T1, E13-T2`

#### E13-T4 `[UI/Design/Motion]` Upgrade `/login`, `/v/[slug]`, `/my-bookings` & Venue OS with Signature Motion & Approval Status
- **Description:** Upgrade `/login` to the full Duet-style `AuroraHeader` + `AnimatedOtpFlow`, add `/my-bookings` digital ticket wallet, enrich `/v/[slug]` with amenities + verified reviews + smooth spring checkout sheet, and add a clear `Pending Admin Approval / Live / Rejected` banner inside Venue OS.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: `/login` matches the reference video choreography verbatim. `/my-bookings` features sliding `Upcoming / Past / Cancelled` tabs (`layoutId`), quick-open QR Pass modal, and 1-tap Cancel. `/v/[slug]` adds amenity icons, verified review cards, and smooth slot-tap pulse. Venue OS shows an Amber `Pending Admin Review` or Emerald `Live on PlayOS` banner with rejection feedback if rejected.
- **Backend, API & DB Work:** Connects `/my-bookings` to `GET /api/bookings/me`, `/v/[slug]` reviews to `/api/public/venues/[slug]/reviews`, and `ApprovalStatusBanner` to venue's DB `approval_status`.
- **Target File Paths:** `apps/web/src/app/login/page.tsx`, `apps/web/src/app/my-bookings/page.tsx`, `apps/web/src/app/v/[slug]/page.tsx`, `apps/web/src/components/booking/VenueReviewsSection.tsx`, `apps/web/src/components/venue-os/ApprovalStatusBanner.tsx`
- **Acceptance Criteria:**
  - [ ] Full player journey works end-to-end without typing a single URL manually: `/` -> `/v/[slug]` -> OTP modal -> UPI Checkout -> `/bookings/[id]` -> `/my-bookings`.
  - [ ] Venue owners clearly see their venue's Admin approval state and rejection reason if applicable.
- **Automated Tests Required:** Component tests verify `/my-bookings` tabs, review form, and approval status banners.
- **Dependencies:** `Depends on: E13-T3`

## Epic 14: Social Play & Anti-Scam Moat (Open Games Escrow, Match Chat, Sub Radar & Show-Up Guarantee)

**Goal:** Deliver Playo/Hudle's core social-play features upgraded with our unfair anti-scam moat: Verified-Host Open Games with atomic UPI Escrow Split-Pay, Match Coordination Chat, 1-tap Emergency Sub Radar (5 km), and automated ₹150 Show-Up Guarantee wallet credit on late venue cancellations.

### User Stories
- US-14.1: As a player who booked a court, I want to host an Open Game where joining players pay their split into PlayOS Escrow so nobody can scam or ghost me off-app.
- US-14.2: As a solo player, I want to browse open games near me by sport and skill level, join with 1-tap UPI split-pay, and coordinate in a clean match chat.
- US-14.3: As a host facing a last-minute dropout, I want a 1-tap 'Need 1 Player' Emergency Sub Radar alert to nearby matching players so my game never cancels.
- US-14.4: As a player, if a venue cancels within 4 hours of kickoff, I want an automatic 100% refund PLUS a ₹150 Show-Up Guarantee wallet credit funded from the venue's reliability penalty.

### Atomic Tasks

#### E14-T1 `[Backend/Payments/Social-Play]` Open Games & Atomic Escrow Split-Pay APIs (`/api/games`, `/join`, `/release`)
- **Description:** Allow confirmed booking holders to create Verified Open Games (`spotsTotal`, `perPlayerPaise`, `skillLevelMin/Max`, `notes`), let players join by funding their split into `player_escrow_liability` in the double-entry ledger, auto-refund on permitted dropout, and auto-release escrow upon QR check-in.
- **UI Behaviour, Design & Motion Feel:** Powers `/games` discovery feed, spot progress rings (`3/4 joined`), and `Escrow Protected` trust badges.
- **Backend, API & DB Work:** Verify `booking.status === 'confirmed'` and `booking.user_id === session.userId` before creating an Open Game. Post balanced double-entry escrow ledger rows on join, refund, and check-in release.
- **Target File Paths:** `apps/web/src/app/api/games/route.ts`, `apps/web/src/app/api/games/[id]/join/route.ts`, `apps/web/src/app/api/games/[id]/leave/route.ts`, `packages/payments/src/escrow.ts`, `apps/web/src/app/api/games/__tests__/open-games.test.ts`
- **Acceptance Criteria:**
  - [ ] Cannot create an Open Game without a confirmed booking ID.
  - [ ] Joining player's split is held in balanced escrow ledger and released to host/venue on QR check-in.
  - [ ] Dropout within cutoff triggers 100% instant escrow refund.
- **Automated Tests Required:** Integration tests verify verified-host guard, spot capacity lock, and `SUM(debit) === SUM(credit)` across escrow lifecycle.
- **Dependencies:** `Depends on: E11-T3`

#### E14-T2 `[Backend/Social-Play]` Utility Match Chat, Emergency Sub Radar (5 km) & Show-Up Guarantee Engine
- **Description:** Implement participant-only match coordination chat, 1-tap PostGIS 5 km Emergency Sub Radar broadcast with optional fill discount, and automatic ₹150 Show-Up Guarantee wallet credit when a venue cancels within 4 hours of slot start.
- **UI Behaviour, Design & Motion Feel:** Powers in-game chat drawer, animated radar pulse modal (`Searching players within 5 km...`), and Player Wallet credit balance chip.
- **Backend, API & DB Work:** Sub Radar queries players in DB within `5000m` (`ST_DWithin`) matching sport/skill and dispatches WhatsApp/push via `NotificationProvider`. Show-Up Guarantee triggers inside `POST /api/bookings/[id]/cancel` when initiated by `venue_owner` within DB-configured `show_up_guarantee_window_minutes` (default 240m), posting balanced ledger rows debiting `venue_payable` and crediting `player_wallet` (`15000` paise from `platform_configs`).
- **Target File Paths:** `apps/web/src/app/api/games/[id]/messages/route.ts`, `apps/web/src/app/api/games/[id]/sub-radar/route.ts`, `packages/payments/src/show-up-guarantee.ts`, `apps/web/src/app/api/games/__tests__/sub-radar-guarantee.test.ts`
- **Acceptance Criteria:**
  - [ ] Match chat restricts read/write strictly to game host and joined participants (`403` otherwise).
  - [ ] Venue cancellation within 4 hours automatically credits `15000` paise to player wallet with balanced ledger entries.
- **Automated Tests Required:** Integration tests verify chat RBAC, PostGIS 5 km radius query, and balanced Show-Up Guarantee ledger posting.
- **Dependencies:** `Depends on: E14-T1`

#### E14-T3 `[UI/Design/Motion/Social-Play]` Open Games Lobby (`/games`), Host Game Modal, Match Chat & Sub Radar UI
- **Description:** Build the animated Open Games Lobby where players discover nearby games, host games from their confirmed bookings, pay their escrow split in 1 tap, chat with teammates, and fire the Emergency Sub Radar.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: Sport + skill filter pills, game cards with circular animated spot-fill rings (`3/4`), `Escrow Protected` emerald shield, `Host a Game` flow linked from `/my-bookings`, smooth slide-up `MatchChatDrawer`, and an animated concentric emerald radar wave (`SubRadarPulseModal`) when triggering `Need 1 Player`.
- **Backend, API & DB Work:** Consumes `/api/games`, `/join`, `/leave`, `/messages`, and `/sub-radar`.
- **Target File Paths:** `apps/web/src/app/games/page.tsx`, `apps/web/src/app/games/[id]/page.tsx`, `apps/web/src/components/games/HostGameDialog.tsx`, `apps/web/src/components/games/MatchChatDrawer.tsx`, `apps/web/src/components/games/SubRadarPulseModal.tsx`
- **Acceptance Criteria:**
  - [ ] Players can filter open games by city, sport, and skill level and join in <= 3 taps.
  - [ ] Hosts can launch a game directly from a confirmed booking and trigger Sub Radar with visual feedback.
- **Automated Tests Required:** Component tests verify game card rendering, join/leave state updates, and chat submission.
- **Dependencies:** `Depends on: E13-T3, E14-T2`

## Epic 15: Player Retention: Verified Elo Ratings, Leaderboards, Passes & Tournaments

**Goal:** Deliver Playo/Hudle retention loops upgraded with integrity: dual-confirmed post-match Elo skill ratings, city/locality leaderboards, Off-Peak / Venue Passes, and weekend Tournament & Corporate League brackets.

### User Stories
- US-15.1: As a competitive player, I want dual-confirmed post-match score logging that updates my verified Elo rating and places me on my city's leaderboard.
- US-15.2: As a regular player, I want to buy an Off-Peak Pass or Venue Membership bundle to save on weekday slots.
- US-15.3: As a player or corporate organizer, I want to browse and register for local tournaments and view live elimination/round-robin brackets.

### Atomic Tasks

#### E15-T1 `[Backend/Social-Play]` Dual-Confirmed Match Scoring, Elo Rating Engine & City Leaderboards API
- **Description:** Implement the anti-inflation Elo rating engine requiring both team captains to confirm the score before updating `player_elo_ratings`, plus city/locality/sport leaderboard queries.
- **UI Behaviour, Design & Motion Feel:** Powers verified Elo badge (`1420 Elo • Gold`), post-match score confirmation card, and `/leaderboards` podium.
- **Backend, API & DB Work:** Pure K-factor Elo calculator with anti-inflation dampening. Score enters `pending_opponent_confirmation` until the second captain confirms; only then updates both ratings atomically.
- **Target File Paths:** `apps/web/src/lib/elo/calculator.ts`, `apps/web/src/app/api/matches/score/route.ts`, `apps/web/src/app/api/leaderboards/route.ts`, `apps/web/src/lib/elo/__tests__/calculator.test.ts`
- **Acceptance Criteria:**
  - [ ] Single-sided score submission never mutates Elo until opponent confirms.
  - [ ] Leaderboard API filters dynamically by any DB `cityId`, `localityId`, and `sportId`.
- **Automated Tests Required:** Unit tests verify Elo math symmetry and dual-confirmation guard.
- **Dependencies:** `Depends on: E11-T3`

#### E15-T2 `[Backend/Payments]` Off-Peak / Venue Passes & Tournament Bracket APIs (`/api/passes`, `/api/tournaments`)
- **Description:** Build APIs for purchasing DB-configured Off-Peak / Venue Passes (redeemable during checkout in integer paise) and registering for single-elimination / round-robin tournaments with automated bracket generation.
- **UI Behaviour, Design & Motion Feel:** Powers `/passes` membership cards, checkout pass-redemption toggle, and `/tournaments` bracket viewer.
- **Backend, API & DB Work:** All pass prices and tournament entry fees stored in integer paise and posted through the balanced double-entry ledger. Pure bracket generator supports 4, 8, 16, and 32 teams.
- **Target File Paths:** `apps/web/src/app/api/passes/route.ts`, `apps/web/src/app/api/passes/purchase/route.ts`, `apps/web/src/app/api/tournaments/route.ts`, `apps/web/src/app/api/tournaments/[id]/register/route.ts`, `apps/web/src/lib/tournaments/brackets.ts`
- **Acceptance Criteria:**
  - [ ] Purchasing a pass posts balanced ledger rows and grants redeemable credits in `user_passes`.
  - [ ] Bracket generator produces deterministic valid rounds for 4/8/16-team draws.
- **Automated Tests Required:** Unit + integration tests verify bracket generation, pass credit deduction, and ledger balance.
- **Dependencies:** `Depends on: E11-T3`

#### E15-T3 `[UI/Design/Motion]` Player Profile, Elo Leaderboards (`/leaderboards`), Passes (`/passes`) & Tournaments (`/tournaments`) UI
- **Description:** Build the player profile (wallet balance, verified Elo badges, active passes, match history), animated city leaderboards, Off-Peak Pass cards, and interactive Tournament Bracket viewer.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: Top-3 animated podium on `/leaderboards` with city/sport filter pills, holographic-accent Pass cards with remaining hours bar, and clean horizontally scrollable `BracketViewer`.
- **Backend, API & DB Work:** Consumes `/api/leaderboards`, `/api/passes`, `/api/tournaments`, and `/api/matches/score`.
- **Target File Paths:** `apps/web/src/app/profile/page.tsx`, `apps/web/src/app/leaderboards/page.tsx`, `apps/web/src/app/passes/page.tsx`, `apps/web/src/app/tournaments/page.tsx`, `apps/web/src/components/tournaments/BracketViewer.tsx`
- **Acceptance Criteria:**
  - [ ] All data loads dynamically from PostgreSQL (zero hardcoded players, passes, or tournaments).
  - [ ] Mobile-responsive layout across `390px` and desktop viewports.
- **Automated Tests Required:** Component tests verify podium rendering, pass cards, and bracket round layout.
- **Dependencies:** `Depends on: E13-T3, E15-T1, E15-T2`

## Epic 16: Native Mobile App (`apps/mobile` — Expo React Native iOS & Android)

**Goal:** Build the full cross-platform iOS & Android mobile app inside `apps/mobile/` using Expo, Expo Router, React Native Reanimated v3, and Gesture Handler—delivering the exact fluid animation quality from the attached Duet videos connected directly to the PlayOS India backend.

### User Stories
- US-16.1: As a mobile player on iOS or Android, I want a silky-smooth native app with fluid splash, aurora-morphing OTP login, haptic feedback, and 1-tap UPI booking.
- US-16.2: As a mobile player, I want an offline-capable Digital Ticket Wallet with scannable QR codes, Open Games discovery, and push notifications.
- US-16.3: As a venue receptionist on a phone or tablet, I want a native Staff Mode with instant camera QR check-in and 1-tap walk-in logging.

### Atomic Tasks

#### E16-T1 `[Mobile/Infra]` Initialize Expo React Native Workspace (`apps/mobile`), Expo Router, Reanimated v3 & Typed API Client
- **Description:** Replace `apps/mobile/.gitkeep` with a production Expo SDK 52 + Expo Router + `react-native-reanimated` + `react-native-gesture-handler` + `expo-haptics` workspace sharing `@playos/validators` types and connecting to `EXPO_PUBLIC_API_URL`.
- **UI Behaviour, Design & Motion Feel:** Locks exact Deep Slate (`#0F172A`), Electric Emerald (`#059669`), Amber (`#D97706`), and Reanimated spring config presets matching `docs/DESIGN_MOTION_SPEC.md`.
- **Backend, API & DB Work:** Typed API client attaches secure token/session storage (`expo-secure-store`), handles `401` refresh, and parses standardized `{ error: { code, message, details } }` envelopes.
- **Target File Paths:** `apps/mobile/package.json`, `apps/mobile/app.json`, `apps/mobile/tsconfig.json`, `apps/mobile/babel.config.js`, `apps/mobile/src/lib/api-client.ts`, `apps/mobile/src/theme/tokens.ts`
- **Acceptance Criteria:**
  - [ ] `pnpm --filter @playos/mobile typecheck` passes cleanly inside the Turborepo monorepo.
  - [ ] Zero hardcoded API URLs (uses `EXPO_PUBLIC_API_URL` for Dev vs. Prod).
- **Automated Tests Required:** Unit tests verify API client auth headers and error envelope parsing.
- **Dependencies:** `Depends on: E11-T1`

#### E16-T2 `[Mobile/Design/Motion]` Native Splash, Aurora Morphing Auth & Signature OTP Petal-to-Badge Screen (Reanimated v3)
- **Description:** Implement the exact native iOS/Android choreography shown in the reference Duet videos using Reanimated v3 shared values + `expo-haptics`.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: Full-bleed splash -> spring logo reveal -> curved bottom white sheet sliding over animated aurora gradient header -> smooth height/hue morph between Login & Create Profile -> 6 staggered wave-entry OTP pills with odometer digit flip -> on 6th digit, 6 boxes morph into 6 orbiting rotating pill petals (`Checking your code`) -> on error, snap back with haptic error buzz + horizontal shake (`Let's try again`) -> on success, petals converge into a blooming scalloped Emerald verified badge with animated SVG checkmark + haptic success pulse (`You're verified!`).
- **Backend, API & DB Work:** Calls `POST /api/auth/otp/send` and `POST /api/auth/otp/verify` and persists authenticated session in `expo-secure-store`.
- **Target File Paths:** `apps/mobile/app/(auth)/login.tsx`, `apps/mobile/src/components/motion/AuroraHeaderNative.tsx`, `apps/mobile/src/components/motion/AnimatedOtpNative.tsx`
- **Acceptance Criteria:**
  - [ ] Runs at smooth 60fps on iOS Simulator and Android Emulator via Reanimated UI worklets.
  - [ ] Haptic feedback fires on digit tap, invalid-code shake, and verified bloom.
- **Automated Tests Required:** Jest/Vitest state-machine tests cover all OTP states and auth API integration.
- **Dependencies:** `Depends on: E16-T1`

#### E16-T3 `[Mobile/UI/Motion]` Native Tab App: Pan-India Discovery, Venue Booking, UPI Checkout & Open Games
- **Description:** Build the native player experience with floating glass tab bar (`Explore`, `Play`, `Tickets`, `Profile`), Admin-driven City/Locality picker, animated Venue Discovery cards, interactive court slot grid, gesture-driven UPI Checkout Bottom Sheet with 5-minute countdown, and Open Games Lobby.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: Gesture-driven `@gorhom/bottom-sheet` checkout drawer, tactile slot press with `expo-haptics` light impact, live amber countdown progress bar, and smooth shared-element venue hero transitions.
- **Backend, API & DB Work:** Consumes `GET /api/public/config`, `GET /api/public/venues`, `GET /api/public/venues/[slug]/slots`, `POST /api/bookings/hold`, and `/api/games`.
- **Target File Paths:** `apps/mobile/app/(tabs)/_layout.tsx`, `apps/mobile/app/(tabs)/index.tsx`, `apps/mobile/app/(tabs)/games.tsx`, `apps/mobile/app/venue/[slug].tsx`, `apps/mobile/src/components/booking/NativeCheckoutSheet.tsx`
- **Acceptance Criteria:**
  - [ ] Players can discover Admin-approved venues in any enabled Indian city, hold a slot, and complete UPI checkout end-to-end.
  - [ ] 409 slot conflicts trigger haptic warning + instant slot grid refresh.
- **Automated Tests Required:** Unit/component tests verify dynamic city/sport filtering and hold/409 handling.
- **Dependencies:** `Depends on: E13-T2, E14-T1, E16-T2`

#### E16-T4 `[Mobile/UI/Motion]` Native Offline QR Ticket Wallet, Player Profile & Staff Camera QR Check-In Mode
- **Description:** Build the offline-cached Digital Ticket Wallet (QR code + 6-digit PIN + 100% self-service cancel), Player Profile (Elo badge, wallet credit, passes), and a native Staff Mode (`expo-camera` barcode scanner + 6-digit PIN fallback + 1-tap walk-in grid) for `venue_staff` and `venue_owner` accounts.
- **UI Behaviour, Design & Motion Feel:** Design & Motion: Wallet-style stacked booking pass cards with high-brightness QR modal, emerald verified check-in flash with haptic confirmation on native camera scan, and role-gated `Switch to Venue Staff Mode` toggle in Profile.
- **Backend, API & DB Work:** Caches confirmed bookings locally in AsyncStorage/SecureStore for offline QR display; Staff scanner calls `POST /api/venue-os/check-in` and `POST /api/venue-os/walk-ins`.
- **Target File Paths:** `apps/mobile/app/(tabs)/tickets.tsx`, `apps/mobile/app/(tabs)/profile.tsx`, `apps/mobile/app/staff/check-in.tsx`, `apps/mobile/app/staff/grid.tsx`
- **Acceptance Criteria:**
  - [ ] Confirmed QR pass and 6-digit PIN remain viewable even in Airplane Mode.
  - [ ] Staff camera scan validates QR HMAC and flips booking to `checked_in`.
- **Automated Tests Required:** Tests verify offline pass caching, check-in payload dispatch, and role-gated staff toggle.
- **Dependencies:** `Depends on: E15-T1, E16-T3`
