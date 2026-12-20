# PlayOS India — API Contracts & RBAC (`docs/API_CONTRACTS.md`)

## 1. REST Endpoint Contracts

| Method & Route | Purpose | Request Schema | Success Response | Error Statuses |
| :--- | :--- | :--- | :--- | :--- |
| `GET /api/public/config` | Fetch active DB cities, localities & sports catalog | None | `{ cities, localities, sports }` | `500` |
| `POST /api/auth/otp/send` | Generate and dispatch 6-digit OTP | `{ phone }` (E.164) | `{ success: true, message }` | `400`, `429` |
| `POST /api/auth/otp/verify` | Verify OTP & set HTTP-only session cookie | `{ phone, otp }` | `{ success: true, user: UserDTO }` | `400`, `401` |
| `POST /api/auth/logout` | Clear session cookie | None | `{ success: true }` | `200` |
| `GET /api/public/venues/[slug]` | Fetch public direct booking venue & courts | Path `slug` | `{ venue: VenueDTO, courts: CourtDTO[] }` | `404` |
| `GET /api/public/venues/[slug]/slots` | Live IST availability matrix + DB prices | Query `date=YYYY-MM-DD`, `sport?` | `{ date, slots: SlotAvailabilityDTO[] }` | `400`, `404` |
| `POST /api/bookings/hold` | Acquire 5-min Redis lock + Razorpay Order | `{ courtId, slotDate, startTime, bookingSource? }` | `{ bookingId, razorpayOrderId, expiresAt }` | `400`, `401`, `409` |
| `POST /api/webhooks/razorpay` | Idempotent payment capture & ledger commit | Raw Razorpay Webhook JSON | `{ received: true }` | `400`, `500` |
| `POST /api/bookings/[id]/cancel` | 100% full cancellation & refund (0% retained fee) | Authenticated Session | `{ success: true, refundId, amountRefundedPaise }` | `400`, `403`, `404` |
| `POST /api/venue-os/venues` | Owner venue onboarding + ledger account | `{ name, localityId, address, lat, lng, upiId }` | `{ venue: VenueDTO }` | `400`, `401`, `403` |
| `POST /api/venue-os/courts` | Add court using active DB sport | `{ venueId, name, sportSlug, surfaceType }` | `{ court: CourtDTO }` | `400`, `403` |
| `POST /api/venue-os/pricing-rules` | Set hourly court rate in integer paise | `{ courtId, dayOfWeek, startTime, endTime, pricePaise }` | `{ rule: PricingRuleDTO }` | `400`, `403` |
| `GET /api/venue-os/venues/[id]/grid` | Live desk court grid & holds | Query `date=YYYY-MM-DD` | `{ grid: CourtGridDTO[] }` | `401`, `403` |
| `POST /api/venue-os/walk-ins` | 1-tap offline walk-in (Cash/UPI, 0% fee) | `{ courtId, slotDate, startTime, customerPhone, paymentMethod }` | `{ booking: BookingDTO }` | `400`, `403`, `409` |
| `POST /api/venue-os/check-in` | Validate QR HMAC or 6-digit PIN | `{ courtId, qrSecret?, pin? }` | `{ success: true, booking: BookingDTO }` | `400`, `403`, `404` |
| `GET /api/venue-os/venues/[id]/settlements` | Cursor-paginated T+1 payouts & live balance | Query `cursor?`, `limit?` | `{ settlements, ledgerBalancePaise, summary }` | `401`, `403` |

## 2. Standardized Error Response Envelope

Every non-2xx API failure MUST return:

```json
{
  "error": {
    "code": "SLOT_ALREADY_LOCKED",
    "message": "The selected court slot is currently held by another user. Please choose another time.",
    "details": {
      "courtId": "e5b8d9a4-2394-4d82-8bc2-a65c27636e01",
      "slot": "2026-12-21T18:00:00+05:30",
      "retryAfterSeconds": 180
    }
  }
}
```

## 3. Webhook Idempotency & RBAC Enforcements

- **Idempotent Webhooks**: Inspect `webhook_events` and `ledger_entries` for `idempotency_key = 'rzp_pay_' || payload.payment.id`. If already processed, log duplicate and immediately return `200 OK` (`{ received: true }`).
- **Role-Based Access Control**:
  - `player`: Public venues/slots, holding slots, viewing/cancelling own bookings.
  - `venue_staff`: Desk grid, walk-in reservations, QR/PIN check-in for assigned venue only.
  - `venue_owner`: Staff privileges + venue onboarding, courts, pricing rules, bank config, and settlements for owned venues.
  - `admin`: Cross-venue platform administration and reference catalog management.
