import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import {
  buildBookingQrSvgMatrix,
  encodeBookingQrToken,
  signBookingQrHmac,
  verifyBookingQrHmac,
  verifyBookingQrToken,
} from "../qr-ticket";
import { dispatchBookingConfirmationAsync } from "../ticket-dispatcher";
import {
  MetaWhatsAppCloudAdapter,
  dispatchAndLogBookingTicket,
} from "../whatsapp";

function prepareCoreSqlForPglite(rawSql: string): string {
  return rawSql
    .replace(/CREATE EXTENSION IF NOT EXISTS postgis;/gi, "-- postgis skipped in PGlite")
    .replace(/GEOMETRY\s*\([^)]+\)/gi, "TEXT")
    .replace(
      /CREATE INDEX IF NOT EXISTS venues_location_gist_idx[\s\S]*?;/gi,
      "-- GIST index skipped in PGlite",
    );
}

let testPg: PGlite;
let testDb: ReturnType<typeof drizzle<typeof schema>>;

vi.mock("@playos/db", async () => {
  const actual = await vi.importActual<typeof DbModule>("@playos/db");
  return {
    ...actual,
    getDb: () => testDb,
  };
});

describe("Signed HMAC QR ticket & WhatsApp NotificationProvider", () => {
  let bookingId: string;
  let courtId: string;
  let playerId: string;

  beforeAll(async () => {
    process.env.QR_HMAC_SECRET = "test-qr-hmac-secret-at-least-32-chars";
    process.env.NOTIFICATION_PROVIDER = "mock";
    testPg = new PGlite();
    const dbPkgDir = path.dirname(require.resolve("@playos/db/package.json"));
    const coreSql = readFileSync(
      path.join(dbPkgDir, "migrations/0001_core_tables.sql"),
      "utf8",
    );
    const ledgerSql = readFileSync(
      path.join(dbPkgDir, "migrations/0002_ledger_and_ops.sql"),
      "utf8",
    );
    await testPg.exec(prepareCoreSqlForPglite(coreSql));
    await testPg.exec(ledgerSql);
    testDb = drizzle(testPg, { schema });
  });

  afterAll(async () => {
    await testPg.close();
  });

  beforeEach(async () => {
    await testPg.exec(`
      TRUNCATE TABLE
        notification_logs,
        webhook_events,
        ledger_entries,
        venue_settlements,
        ledger_accounts,
        venue_regulars,
        bookings,
        pricing_rules,
        courts,
        venues,
        users,
        platform_configs,
        sports_catalog,
        serviceable_localities,
        cities
      CASCADE;
    `);
    const seeded = await schema.seedProdReference(testDb);

    const [owner] = await testDb
      .insert(schema.users)
      .values({ phone: "+919000000111", fullName: "Owner", role: "venue_owner" })
      .returning({ id: schema.users.id });

    const [player] = await testDb
      .insert(schema.users)
      .values({ phone: "+919876543210", fullName: "Player", role: "player" })
      .returning({ id: schema.users.id });
    playerId = player!.id;

    const [venue] = await testDb
      .insert(schema.venues)
      .values({
        ownerId: owner!.id,
        localityId: seeded.localityIds.gachibowli!,
        name: "Notification Arena",
        slug: "notification-arena",
        address: "Plot 9, Gachibowli",
        location: "SRID=4326;POINT(78.3489 17.4401)",
      })
      .returning({ id: schema.venues.id });

    const [court] = await testDb
      .insert(schema.courts)
      .values({
        venueId: venue!.id,
        sportId: seeded.sportIds.badminton!,
        name: "Court 1",
        surfaceType: "Synthetic Mat",
      })
      .returning({ id: schema.courts.id });
    courtId = court!.id;

    const [booking] = await testDb
      .insert(schema.bookings)
      .values({
        bookingReference: "PLY-202701-WA01",
        courtId,
        userId: playerId,
        slotDate: "2027-01-25",
        startTime: "18:00",
        endTime: "19:00",
        basePricePaise: 50_000,
        platformFeePaise: 0,
        totalPricePaise: 50_000,
        status: "confirmed",
        bookingSource: "direct_link",
        checkInPin: "482910",
      })
      .returning({ id: schema.bookings.id });
    bookingId = booking!.id;
  });

  it("verifies HMAC QR sign/verify round-trip and rejects tampered payloads or secrets", () => {
    const payload = {
      bookingId: "bk-123",
      courtId: "ct-456",
      slotDate: "2027-01-25",
      startTime: "18:00",
    };

    const hmac = signBookingQrHmac(payload);
    expect(hmac).toHaveLength(64);
    expect(verifyBookingQrHmac(payload, hmac)).toBe(true);

    // Tampered startTime must fail verification
    expect(
      verifyBookingQrHmac({ ...payload, startTime: "19:00" }, hmac),
    ).toBe(false);

    const token = encodeBookingQrToken(payload);
    const verified = verifyBookingQrToken(token);
    expect(verified).toMatchObject(payload);

    // Tampered token payload fails
    const rawObj = JSON.parse(
      Buffer.from(token, "base64url").toString("utf8"),
    ) as Record<string, string>;
    rawObj.courtId = "ct-hijack";
    const tamperedToken = Buffer.from(JSON.stringify(rawObj), "utf8").toString(
      "base64url",
    );
    expect(verifyBookingQrToken(tamperedToken)).toBeNull();

    // Deterministic 21x21 SVG QR matrix has finder corners populated
    const matrix = buildBookingQrSvgMatrix(token);
    expect(matrix).toHaveLength(21);
    expect(matrix[0]?.[0]).toBe(true);
    expect(matrix[0]?.[20]).toBe(true);
  });

  it("dispatches mocked WhatsApp pass and persists notification_logs with external message ID", async () => {
    await dispatchBookingConfirmationAsync({
      bookingId,
      courtId,
      slotDate: "2027-01-25",
      startTime: "18:00",
      userId: playerId,
    });

    const logs = await testDb
      .select()
      .from(schema.notificationLogs)
      .where(eq(schema.notificationLogs.bookingId, bookingId));

    expect(logs).toHaveLength(1);
    expect(logs[0]?.status).toBe("dispatched");
    expect(logs[0]?.channel).toBe("whatsapp");
    expect(logs[0]?.recipientPhone).toBe("+919876543210");
    expect(logs[0]?.externalMessageId).toMatch(/^wamid\.mock_/);
  });

  it("logs failed status safely when MetaWhatsAppCloudAdapter receives HTTP error", async () => {
    const failingAdapter = new MetaWhatsAppCloudAdapter({
      accessToken: "meta-token",
      phoneNumberId: "1234567890",
      fetchImpl: async () => new Response("Rate limit", { status: 429 }),
    });

    const result = await dispatchAndLogBookingTicket({
      db: testDb,
      provider: failingAdapter,
      bookingId,
      recipientPhone: "+919876543210",
      bookingReference: "PLY-202701-WA01",
      venueName: "Notification Arena",
      courtName: "Court 1",
      slotDate: "2027-01-25",
      startTime: "18:00",
      checkInPin: "482910",
      qrToken: "token",
    });

    expect(result.status).toBe("failed");

    const logs = await testDb
      .select()
      .from(schema.notificationLogs)
      .where(eq(schema.notificationLogs.bookingId, bookingId));
    expect(logs).toHaveLength(1);
    expect(logs[0]?.status).toBe("failed");
    expect(logs[0]?.externalMessageId).toBeNull();
  });
});
