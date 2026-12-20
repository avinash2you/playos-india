# PlayOS India — System Architecture (`docs/ARCHITECTURE.md`)

Complete autonomous engineering architecture for Phase 0 and Phase 1 execution on `playos-india` (pan-India DB-driven architecture, launching Phase 0 & 1 in the West Hyderabad micro-corridor).

## 1. Monorepo Layout (Turborepo + pnpm)

Strict workspace dependency boundary enforcement prevents UI and API layers from drifting into coupled monolith patterns:

```text
├── apps/
│   ├── web/              # Next.js 14 App Router (Public Direct Booking `/v/[slug]` + Venue OS B2B Portal)
│   └── mobile/           # [Reserved for Phase 2] Expo React Native client (.gitkeep only in Phase 1)
├── packages/
│   ├── db/               # Drizzle ORM schema, migrations, PostGIS SQL helpers, Dev/Prod DB guards & seeds
│   ├── validators/       # Shared Zod schemas for API payloads, system enums, and error envelopes
│   ├── payments/         # Abstracted PaymentProvider interface + Razorpay PG, RazorpayX & Mock adapters
│   └── ui/               # Shared shadcn/ui components, design tokens, and strongly typed asset registry (`src/assets.ts`)
├── docs/                 # Canonical engineering specifications
│   ├── ARCHITECTURE.md
│   ├── ASSET_MANIFEST.md
│   ├── DATABASE_SCHEMA.md
│   ├── API_CONTRACTS.md
│   └── AGENT_RULES.md
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

## 2. Locked Tech Stack

| Layer | Locked Technology | Technical Rationale |
| :--- | :--- | :--- |
| Monorepo Orchestration | Turborepo + pnpm | Strict workspace isolation, cached pipelines, single root lockfile |
| Web Framework | Next.js 14 (App Router) | React Server Components for fast `/v/[slug]` SEO & OG unfurls; Route Handlers for high-throughput APIs |
| Database & Spatial | PostgreSQL 16 + PostGIS (Supabase) | Native PostGIS spatial queries (`ST_DWithin`, `ST_Distance`, `ST_Contains`) for DB-driven locality polygons |
| ORM & Migrations | Drizzle ORM + drizzle-kit | Type-safe SQL, zero hidden schema magic, explicit SQL migrations |
| Distributed State & Locks | Upstash Redis (Serverless) | Single-command atomic slot locks (`SET NX EX 300`) with zero cold-start penalty |
| Validation & Contracts | Zod (`packages/validators`) | Universal source of truth across forms, APIs, and DB guards |
| Payment Gateway & Payouts | Razorpay PG + RazorpayX (`packages/payments`) | Native UPI Intent checkout; isolated T+1/T+2 batch payouts behind `PaymentProvider` |
| UI & Design Tokens | Tailwind CSS + shadcn/ui (Radix UI) | Accessible, zero-runtime-overhead primitives adapted for mobile slot grids |
| Communications | `NotificationProvider` (Meta WhatsApp Cloud API + Mock, swappable to Twilio/Gupshup) | Automated instant dispatch of WhatsApp booking passes with dynamic QR codes |
| Testing & Verification | Vitest + Playwright | Concurrency race tests, double-entry ledger audits, and mobile E2E booking flows |

## 3. Environment Separation (Dev DB vs. Prod DB) & Zero Hardcoding

- **Separate Dev DB & Prod DB**: Development/CI (`APP_ENV=development`) uses an isolated Supabase Dev database, Upstash Dev Redis, Razorpay Test keys, and Mock/Sandbox WhatsApp adapter. Production (`APP_ENV=production`) uses an isolated Supabase Prod database, Upstash Prod Redis, Razorpay Live keys, and Meta WhatsApp Cloud API.
- **Production Safety Guard**: `packages/db/src/env.ts` exports `assertNonProductionDatabase()`. Any development seed (`seed-dev.ts`) or test reset script MUST invoke this guard first and abort immediately if `APP_ENV=production` or `NODE_ENV=production`.
- **Zero Hardcoded Dynamic Data**: Cities, serviceable localities, sports catalog, venues, courts, operating hours, pricing rules, cancellation cutoffs, and commission basis points MUST be read dynamically from PostgreSQL (`cities`, `serviceable_localities`, `sports_catalog`, `platform_configs`)—never hardcoded in UI components or API handlers. Expanding from West Hyderabad to any Indian city requires DB rows only, with zero code changes.

## 4. Launch Configuration & Standards

- **Phase 1 Seeded Launch Corridor**: Hyderabad — West Hyderabad localities (`Gachibowli`, `Kondapur`, `Kokapet`, `Manikonda`, `Narsingi`) seeded as active rows in `serviceable_localities`.
- **Phase 1 Seeded Sports**: `badminton`, `pickleball`, and `box_cricket` seeded as active rows in `sports_catalog`.
- **Currency & Precision**: Indian Rupee (INR) stored strictly as 64-bit integer paise (`100 paise = ₹1.00`). Floating-point arithmetic for currency is strictly prohibited.
- **Timezone Standard**: `Asia/Kolkata` (IST, UTC+05:30) for all cron jobs, slot calculations, and UI rendering. Operational slots are indexed as `YYYY-MM-DD` and `HH:mm`.
- **Phone Standard**: ITU E.164 Indian mobile format (`+91XXXXXXXXXX`).

## 5. Five-Step Slot-Locking Concurrency Flow

1. **Hold Request (`POST /api/bookings/hold`)**: Authenticated player selects court, IST date, and 60-minute slot.
2. **Atomic Redis Lock**: Server executes:
   ```text
   SET venue:{venueId}:court:{courtId}:slot:{YYYY-MM-DD}:{HH:mm} {userId} NX EX 300
   ```
   If Redis returns `null`, API immediately returns `409 Conflict` (`SLOT_ALREADY_LOCKED`) with `retryAfterSeconds` from `TTL`.
3. **Pending Order Creation**: Server computes DB-driven `basePricePaise` and `platformFeePaise` (`0` for `direct_link` or `venue_regulars.is_direct_regular = true`; DB `marketplace_commission_bps` otherwise), inserts `bookings` row (`status = 'pending_payment'`, `expires_at = NOW() + INTERVAL '5 minutes'`), and creates a Razorpay Order via `PaymentProvider.createOrder`. On any error, the Redis lock is released immediately via ownership-checked Lua script.
4. **Idempotent Webhook & Atomic Ledger Commit (`POST /api/webhooks/razorpay`)**:
   - Verify `X-Razorpay-Signature` with constant-time SHA-256 HMAC.
   - Check `webhook_events` and `ledger_entries.idempotency_key = 'rzp_pay_' || payment.id`; return `200 OK` on duplicate without mutating state.
   - Inside a single PostgreSQL transaction (`BEGIN ... COMMIT`): record `webhook_events`, update booking `pending_payment -> confirmed`, insert balanced append-only double-entry `ledger_entries`, and upsert `venue_regulars`.
   - Post-commit: `DEL` Redis lock and enqueue WhatsApp QR pass dispatch.
5. **Lock Expiration & Sweeper**: Abandoned checkouts expire naturally in Redis after 300s; the expiration sweeper marks orphaned `pending_payment` rows where `expires_at < NOW()` as `expired`, releasing the PostgreSQL partial unique index.

## 6. RBI September 2025 Compliance & Payment Abstraction

To eliminate marketplace split-settlement regulatory exposure during Phase 1 (before Rs. 40 Lakhs GST-3B turnover threshold):
- All customer payments flow through **Razorpay Payment Gateway (PG)** via UPI Intent into the platform's primary merchant account.
- All funds are tracked internally via an **immutable append-only double-entry ledger** in PostgreSQL.
- Venue payouts execute asynchronously on a **T+1 / T+2 schedule via RazorpayX**.
- All gateway calls sit behind `PaymentProvider` in `packages/payments`:

```ts
export interface PaymentProvider {
  createOrder(params: CreateOrderParams): Promise<PaymentOrder>;
  verifyWebhookSignature(payload: string, signature: string, secret: string): boolean;
  initiateRefund(params: RefundParams): Promise<RefundResult>;
  createPayout(params: PayoutParams): Promise<PayoutResult>;
}
```
