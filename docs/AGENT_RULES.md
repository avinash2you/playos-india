# PlayOS India — Autonomous Engineering Rules (`docs/AGENT_RULES.md`)

## 1. Non-Negotiable Directives for Antigravity

1. **One GitHub Task Per PR**: Execute strictly within the assigned GitHub Issue's Description and Acceptance Criteria. Zero out-of-scope edits or speculative refactors.
2. **Shared Types First**: Define or update Drizzle schemas in `packages/db` and Zod validators in `packages/validators` before building API routes or UI components.
3. **Zero Hardcoded Dynamic Data**: Never hardcode cities, localities, sports, venues, courts, prices, operating hours, cutoff windows, or commission rates in UI or API code—always read from PostgreSQL reference/config tables.
4. **Strict Dev DB vs. Prod DB Isolation**: Never commit credentials; guard all dev seed/reset scripts with `assertNonProductionDatabase()` so Prod DB can never be mutated by dev tooling.
5. **Zero External Stock Images**: Never reference Unsplash, Pexels, Pixabay, Freepik, or remote placeholder URLs. Generate visuals locally into `apps/web/public/images/` and wire them through `packages/ui/src/assets.ts`.
6. **Financial & Concurrency Integrity**:
   - All money stored and calculated strictly as integer paise (`100 paise = ₹1.00`). Floating-point currency fails code review.
   - Ledger entries are strictly append-only (`SUM(debit_paise) === SUM(credit_paise)`). Reversals post balancing offset rows with unique `idempotency_key`.
   - Protect slots with Redis `SET venue:{venueId}:court:{courtId}:slot:{YYYY-MM-DD}:{HH:mm} {userId} NX EX 300` + PostgreSQL partial unique index `unique_active_court_slot`.
   - Webhooks must be strictly idempotent (`200 OK` on duplicate deliveries).
7. **Payment & Notification Encapsulation**: Isolate Razorpay/RazorpayX behind `PaymentProvider` (`packages/payments`) and WhatsApp behind `NotificationProvider`.
8. **Mandatory Local Verification Gate**: Before opening or updating any PR, run and pass:
   - `pnpm typecheck`
   - `pnpm lint`
   - `pnpm test`

## 2. Ready-to-Use Antigravity Kickoff Prompt

```text
You are acting as the autonomous Lead Software Engineer for PlayOS India (`playos-india`).

Before writing code or modifying files, read all system architecture specifications:
- docs/AGENT_RULES.md
- docs/ARCHITECTURE.md
- docs/DATABASE_SCHEMA.md
- docs/ASSET_MANIFEST.md
- docs/API_CONTRACTS.md

Your Task: Implement GitHub Issue #[ISSUE_NUMBER] ([TASK_ID]) strictly according to its Description and Acceptance Criteria.

Mandatory Constraints:
1. One GitHub Task per PR — make no out-of-scope modifications.
2. Zero hardcoded dynamic data — cities, localities, sports, pricing, and configs must come from PostgreSQL.
3. Respect Dev DB vs. Prod DB isolation.
4. Use integer paise for all monetary values; append-only balanced ledger entries.
5. Zero external stock URLs; wire all local visuals through packages/ui/src/assets.ts.
6. Run and pass `pnpm typecheck`, `pnpm lint`, and `pnpm test` before reporting completion.
```

## 3. Pull Request Verification Checklist

- [ ] **Scope**: Strictly limited to the single GitHub Task's Acceptance Criteria.
- [ ] **Zero Hardcoding & DB Isolation**: Dynamic values read from PostgreSQL; Dev DB vs. Prod DB guards intact.
- [ ] **Schema & Types**: Drizzle schemas and Zod validators updated and exported first.
- [ ] **Assets**: Zero external image URLs; all visuals exist in `apps/web/public/images/` and are registered in `packages/ui/src/assets.ts`.
- [ ] **Financial Precision**: Integer paise everywhere; append-only ledger balances to zero.
- [ ] **Concurrency**: Slot holds protected by Redis `SET NX EX 300` and PostgreSQL partial unique index.
- [ ] **Payments**: Gateway calls isolated behind `PaymentProvider`.
- [ ] **Local Gate**: `pnpm typecheck && pnpm lint && pnpm test` returns zero errors.
