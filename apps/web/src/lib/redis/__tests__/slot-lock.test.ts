import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import { InMemorySlotLockRedis } from "../client";
import {
  acquireSlotLock,
  buildSlotLockKey,
  getConfiguredHoldTtlSeconds,
  releaseSlotLock,
} from "../slot-lock";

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

describe("Upstash Redis atomic slot lock (SET NX EX 300)", () => {
  beforeAll(async () => {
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
    await schema.seedProdReference(testDb);
  });

  afterAll(async () => {
    await testPg.close();
  });

  it("formats canonical slot lock key and reads TTL dynamically from platform_configs", async () => {
    const key = buildSlotLockKey({
      venueId: "venue-1",
      courtId: "court-1",
      slotDate: "2026-12-21",
      startTime: "18:00:00",
    });
    expect(key).toBe("venue:venue-1:court:court-1:slot:2026-12-21:18:00");

    const ttlSeconds = await getConfiguredHoldTtlSeconds();
    expect(ttlSeconds).toBe(300);
  });

  it("ensures exactly 1 winner and 19 rejections in a 20-way parallel Promise.all storm", async () => {
    const redis = new InMemorySlotLockRedis();
    const coords = {
      venueId: "venue-a",
      courtId: "court-1",
      slotDate: "2026-12-21",
      startTime: "19:00",
    };

    const callers = Array.from({ length: 20 }, (_, index) => `user-${index + 1}`);
    const results = await Promise.all(
      callers.map((userId) =>
        acquireSlotLock({
          ...coords,
          userId,
          redisClient: redis,
        }),
      ),
    );

    const winners = results.filter((res) => res.acquired);
    const losers = results.filter((res) => !res.acquired);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(19);
    for (const loser of losers) {
      if (!loser.acquired) {
        expect(loser.retryAfterSeconds).toBeGreaterThan(0);
        expect(loser.retryAfterSeconds).toBeLessThanOrEqual(300);
      }
    }
  });

  it("enforces ownership-safe Lua release so User B cannot unlock User A's hold", async () => {
    const redis = new InMemorySlotLockRedis();
    const coords = {
      venueId: "venue-a",
      courtId: "court-2",
      slotDate: "2026-12-21",
      startTime: "20:00",
    };

    const lockA = await acquireSlotLock({
      ...coords,
      userId: "user-A",
      redisClient: redis,
    });
    expect(lockA.acquired).toBe(true);

    const nonOwnerRelease = await releaseSlotLock({
      ...coords,
      userId: "user-B",
      redisClient: redis,
    });
    expect(nonOwnerRelease.released).toBe(false);

    // Lock still belongs to user-A; user-B still cannot acquire
    const attemptB = await acquireSlotLock({
      ...coords,
      userId: "user-B",
      redisClient: redis,
    });
    expect(attemptB.acquired).toBe(false);

    // Owner release succeeds
    const ownerRelease = await releaseSlotLock({
      ...coords,
      userId: "user-A",
      redisClient: redis,
    });
    expect(ownerRelease.released).toBe(true);

    // Now user-B can acquire cleanly
    const attemptBAfterRelease = await acquireSlotLock({
      ...coords,
      userId: "user-B",
      redisClient: redis,
    });
    expect(attemptBAfterRelease.acquired).toBe(true);
  });

  it("automatically expires hold once 300s TTL elapses", async () => {
    let fakeNow = 1_000_000;
    const redis = new InMemorySlotLockRedis(() => fakeNow);
    const coords = {
      venueId: "venue-a",
      courtId: "court-3",
      slotDate: "2026-12-21",
      startTime: "21:00",
    };

    const first = await acquireSlotLock({
      ...coords,
      userId: "user-A",
      ttlSeconds: 300,
      redisClient: redis,
    });
    expect(first.acquired).toBe(true);

    // Advance 301 seconds -> lock expires
    fakeNow += 301_000;

    const afterExpiry = await acquireSlotLock({
      ...coords,
      userId: "user-B",
      ttlSeconds: 300,
      redisClient: redis,
    });
    expect(afterExpiry.acquired).toBe(true);
  });
});
