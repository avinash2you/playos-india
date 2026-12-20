-- PlayOS India Immutable Double-Entry Ledger, Settlements, Webhooks & Notifications (0002_ledger_and_ops.sql)

CREATE TABLE IF NOT EXISTS ledger_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID REFERENCES venues(id) ON DELETE RESTRICT,
  account_type VARCHAR(32) NOT NULL CHECK (
    account_type IN (
      'gateway_receivable',
      'venue_payable',
      'platform_fee_revenue',
      'customer_refund_payable'
    )
  ),
  currency VARCHAR(3) NOT NULL DEFAULT 'INR',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ledger_accounts_venue_id_account_type_unique
    UNIQUE NULLS NOT DISTINCT (venue_id, account_type)
);

CREATE TABLE IF NOT EXISTS venue_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  payout_reference VARCHAR(100) NOT NULL UNIQUE,
  settlement_date DATE NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  status VARCHAR(20) NOT NULL CHECK (status IN ('processing', 'settled', 'failed')),
  razorpayx_payout_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_group_id UUID NOT NULL,
  account_id UUID NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  booking_id UUID REFERENCES bookings(id) ON DELETE RESTRICT,
  settlement_id UUID REFERENCES venue_settlements(id) ON DELETE RESTRICT,
  entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('debit', 'credit')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ledger_entries_transaction_group_idx
ON ledger_entries (transaction_group_id);

CREATE INDEX IF NOT EXISTS ledger_entries_account_id_idx
ON ledger_entries (account_id);

CREATE OR REPLACE FUNCTION reject_ledger_entries_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is strictly append-only; % operations are prohibited', TG_OP
    USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ledger_entries_no_update_or_delete ON ledger_entries;

CREATE TRIGGER ledger_entries_no_update_or_delete
BEFORE UPDATE OR DELETE ON ledger_entries
FOR EACH ROW
EXECUTE FUNCTION reject_ledger_entries_mutation();

CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(30) NOT NULL,
  event_key VARCHAR(120) NOT NULL UNIQUE,
  event_type VARCHAR(60) NOT NULL,
  payload_hash VARCHAR(64) NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  recipient_phone VARCHAR(15) NOT NULL,
  channel VARCHAR(20) NOT NULL DEFAULT 'whatsapp',
  template_name VARCHAR(50) NOT NULL,
  external_message_id VARCHAR(100),
  status VARCHAR(20) NOT NULL DEFAULT 'dispatched' CHECK (status IN ('dispatched', 'delivered', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
