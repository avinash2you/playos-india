import { eq } from "drizzle-orm";
import { getDb, platformConfigs } from "@playos/db";
import {
  getSlotLockRedisClient,
  type SlotLockRedisClient,
} from "./client";

export const DEFAULT_SLOT_HOLD_TTL_SECONDS = 300;
export const HOLD_TTL_CONFIG_KEY = "default_hold_ttl_seconds";

export interface SlotLockCoordinates {
  venueId: string;
  courtId: string;
  slotDate: string;
  startTime: string;
}

export function buildSlotLockKey(coords: SlotLockCoordinates): string {
  const normalizedTime = coords.startTime.trim().slice(0, 5);
  return `venue:${coords.venueId}:court:${coords.courtId}:slot:${coords.slotDate.trim()}:${normalizedTime}`;
}

export async function getConfiguredHoldTtlSeconds(): Promise<number> {
  try {
    const db = getDb();
    const [row] = await db
      .select({ valueJson: platformConfigs.valueJson })
      .from(platformConfigs)
      .where(eq(platformConfigs.key, HOLD_TTL_CONFIG_KEY))
      .limit(1);

    const parsed = Number(row?.valueJson);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  } catch {
    // Fall back safely to default 300s if config read is unavailable in unit contexts.
  }

  return DEFAULT_SLOT_HOLD_TTL_SECONDS;
}

export type AcquireSlotLockResult =
  | {
      acquired: true;
      key: string;
      ttlSeconds: number;
    }
  | {
      acquired: false;
      key: string;
      retryAfterSeconds: number;
    };

/**
 * Atomically acquires a 5-minute slot hold using Redis `SET key userId NX EX ttl`.
 */
export async function acquireSlotLock(
  options: SlotLockCoordinates & {
    userId: string;
    ttlSeconds?: number;
    redisClient?: SlotLockRedisClient;
  },
): Promise<AcquireSlotLockResult> {
  const redis = options.redisClient ?? getSlotLockRedisClient();
  const key = buildSlotLockKey(options);
  const ttlSeconds =
    options.ttlSeconds ?? (await getConfiguredHoldTtlSeconds());

  const acquired = await redis.setNxEx(key, options.userId, ttlSeconds);
  if (acquired) {
    return {
      acquired: true,
      key,
      ttlSeconds,
    };
  }

  const remainingTtl = await redis.ttl(key);
  if (remainingTtl === -2) {
    const retryAcquired = await redis.setNxEx(key, options.userId, ttlSeconds);
    if (retryAcquired) {
      return {
        acquired: true,
        key,
        ttlSeconds,
      };
    }
  }

  return {
    acquired: false,
    key,
    retryAfterSeconds: remainingTtl > 0 ? remainingTtl : ttlSeconds,
  };
}

/**
 * Ownership-safe release executed atomically via Lua compare-and-delete so User B
 * can never release User A's hold.
 */
export async function releaseSlotLock(
  options: SlotLockCoordinates & {
    userId: string;
    redisClient?: SlotLockRedisClient;
  },
): Promise<{ released: boolean; key: string }> {
  const redis = options.redisClient ?? getSlotLockRedisClient();
  const key = buildSlotLockKey(options);
  const released = await redis.evalCompareAndDelete(key, options.userId);
  return { released, key };
}

/**
 * Unconditionally clears a slot lock after DB booking commit (webhook/walk-in).
 */
export async function forceDeleteSlotLock(
  options: SlotLockCoordinates & {
    redisClient?: SlotLockRedisClient;
  },
): Promise<{ deleted: boolean; key: string }> {
  const redis = options.redisClient ?? getSlotLockRedisClient();
  const key = buildSlotLockKey(options);
  const count = await redis.del(key);
  return { deleted: count > 0, key };
}

/**
 * Batch-reads live Redis slot hold owners via `MGET`.
 */
export async function getActiveSlotHolds(options: {
  slots: readonly SlotLockCoordinates[];
  redisClient?: SlotLockRedisClient;
}): Promise<Map<string, string | null>> {
  const redis = options.redisClient ?? getSlotLockRedisClient();
  const keys = options.slots.map((slot) => buildSlotLockKey(slot));
  if (keys.length === 0) {
    return new Map();
  }
  const values = await redis.mget(keys);
  const result = new Map<string, string | null>();
  keys.forEach((key, index) => {
    result.set(key, values[index] ?? null);
  });
  return result;
}
