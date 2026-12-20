import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function prepareCoreSqlForPglite(rawSql: string): string {
  return rawSql
    .replace(/CREATE EXTENSION IF NOT EXISTS postgis;/gi, "-- postgis skipped in PGlite")
    .replace(/GEOMETRY\s*\([^)]+\)/gi, "TEXT")
    .replace(
      /CREATE INDEX IF NOT EXISTS venues_location_gist_idx[\s\S]*?;/gi,
      "-- GIST index skipped in PGlite",
    );
}

describe("0002_ledger_and_ops.sql append-only ledger & constraints", () => {
  let pg: PGlite;
  let gatewayAccountId: string;
  let venuePayableAccountId: string;

  beforeAll(async () => {
    pg = new PGlite();
    const coreSql = readFileSync(
      path.resolve(__dirname, "../../migrations/0001_core_tables.sql"),
      "utf8",
    );
    const ledgerSql = readFileSync(
      path.resolve(__dirname, "../../migrations/0002_ledger_and_ops.sql"),
      "utf8",
    );

    await pg.exec(prepareCoreSqlForPglite(coreSql));
    await pg.exec(ledgerSql);

    const gwRes = await pg.query<{ id: string }>(`
      INSERT INTO ledger_accounts (venue_id, account_type)
      VALUES (NULL, 'gateway_receivable')
      RETURNING id;
    `);
    gatewayAccountId = gwRes.rows[0]!.id;

    const cityRes = await pg.query<{ id: string }>(`
      INSERT INTO cities (name, slug, state)
      VALUES ('Hyderabad', 'hyderabad', 'Telangana')
      RETURNING id;
    `);
    const locRes = await pg.query<{ id: string }>(
      `
      INSERT INTO serviceable_localities (city_id, name, slug, center_point, service_radius_meters)
      VALUES ($1, 'Gachibowli', 'gachibowli', 'POINT(78.3489 17.4401)', 5000)
      RETURNING id;
      `,
      [cityRes.rows[0]!.id],
    );
    const ownerRes = await pg.query<{ id: string }>(`
      INSERT INTO users (phone, full_name, role)
      VALUES ('+919000000009', 'Owner Ledger', 'venue_owner')
      RETURNING id;
    `);
    const venueRes = await pg.query<{ id: string }>(
      `
      INSERT INTO venues (owner_id, locality_id, name, slug, address, location)
      VALUES ($1, $2, 'Ledger Test Arena', 'ledger-test-arena', 'Gachibowli', 'POINT(78.3489 17.4401)')
      RETURNING id;
      `,
      [ownerRes.rows[0]!.id, locRes.rows[0]!.id],
    );
    const vpRes = await pg.query<{ id: string }>(
      `
      INSERT INTO ledger_accounts (venue_id, account_type)
      VALUES ($1, 'venue_payable')
      RETURNING id;
      `,
      [venueRes.rows[0]!.id],
    );
    venuePayableAccountId = vpRes.rows[0]!.id;
  });

  afterAll(async () => {
    await pg.close();
  });

  it("enforces UNIQUE NULLS NOT DISTINCT (venue_id, account_type) for platform accounts", async () => {
    let errCode: string | undefined;
    try {
      await pg.query(`
        INSERT INTO ledger_accounts (venue_id, account_type)
        VALUES (NULL, 'gateway_receivable');
      `);
    } catch (err) {
      errCode = (err as { code?: string }).code;
    }
    expect(errCode).toBe("23505");
  });

  it("rejects UPDATE and DELETE statements on ledger_entries via DB trigger", async () => {
    const groupId = randomUUID();
    const inserted = await pg.query<{ id: string }>(
      `
      INSERT INTO ledger_entries (
        transaction_group_id, account_id, entry_type, amount_paise, idempotency_key, description
      )
      VALUES
        ($1, $2, 'debit', 45000, 'rzp_pay_immutable_1_debit', 'Gateway receipt'),
        ($1, $3, 'credit', 45000, 'rzp_pay_immutable_1_credit', 'Venue payable credit')
      RETURNING id;
      `,
      [groupId, gatewayAccountId, venuePayableAccountId],
    );
    const entryId = inserted.rows[0]!.id;

    await expect(
      pg.query(`UPDATE ledger_entries SET amount_paise = 50000 WHERE id = $1;`, [
        entryId,
      ]),
    ).rejects.toThrow(/append-only/i);

    await expect(
      pg.query(`DELETE FROM ledger_entries WHERE id = $1;`, [entryId]),
    ).rejects.toThrow(/append-only/i);
  });

  it("rejects amount_paise <= 0 with CHECK constraint 23514 and duplicate idempotency_key with 23505", async () => {
    const groupId = randomUUID();

    let zeroCheckCode: string | undefined;
    try {
      await pg.query(
        `
        INSERT INTO ledger_entries (
          transaction_group_id, account_id, entry_type, amount_paise, idempotency_key, description
        )
        VALUES ($1, $2, 'debit', 0, 'rzp_pay_zero_amount', 'Zero test');
        `,
        [groupId, gatewayAccountId],
      );
    } catch (err) {
      zeroCheckCode = (err as { code?: string }).code;
    }
    expect(zeroCheckCode).toBe("23514");

    let negativeCheckCode: string | undefined;
    try {
      await pg.query(
        `
        INSERT INTO ledger_entries (
          transaction_group_id, account_id, entry_type, amount_paise, idempotency_key, description
        )
        VALUES ($1, $2, 'debit', -500, 'rzp_pay_negative_amount', 'Negative test');
        `,
        [groupId, gatewayAccountId],
      );
    } catch (err) {
      negativeCheckCode = (err as { code?: string }).code;
    }
    expect(negativeCheckCode).toBe("23514");

    await pg.query(
      `
      INSERT INTO ledger_entries (
        transaction_group_id, account_id, entry_type, amount_paise, idempotency_key, description
      )
      VALUES ($1, $2, 'debit', 10000, 'rzp_pay_dup_key_1', 'Original entry');
      `,
      [groupId, gatewayAccountId],
    );

    let dupKeyCode: string | undefined;
    try {
      await pg.query(
        `
        INSERT INTO ledger_entries (
          transaction_group_id, account_id, entry_type, amount_paise, idempotency_key, description
        )
        VALUES ($1, $2, 'debit', 10000, 'rzp_pay_dup_key_1', 'Duplicate entry');
        `,
        [groupId, gatewayAccountId],
      );
    } catch (err) {
      dupKeyCode = (err as { code?: string }).code;
    }
    expect(dupKeyCode).toBe("23505");
  });

  it("enforces unique event_key on webhook_events", async () => {
    await pg.query(`
      INSERT INTO webhook_events (provider, event_key, event_type, payload_hash)
      VALUES ('razorpay', 'evt_rzp_001', 'payment.captured', 'abc123');
    `);

    let dupWebhookCode: string | undefined;
    try {
      await pg.query(`
        INSERT INTO webhook_events (provider, event_key, event_type, payload_hash)
        VALUES ('razorpay', 'evt_rzp_001', 'payment.captured', 'abc123');
      `);
    } catch (err) {
      dupWebhookCode = (err as { code?: string }).code;
    }
    expect(dupWebhookCode).toBe("23505");
  });
});
