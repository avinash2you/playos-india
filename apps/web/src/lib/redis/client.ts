import Redis from "ioredis";

export const RELEASE_LOCK_LUA_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`.trim();

export interface SlotLockRedisClient {
  setNxEx(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  ttl(key: string): Promise<number>;
  get(key: string): Promise<string | null>;
  mget(keys: readonly string[]): Promise<Array<string | null>>;
  del(key: string): Promise<number>;
  evalCompareAndDelete(key: string, expectedValue: string): Promise<boolean>;
}

interface MemoryEntry {
  value: string;
  expiresAtMs: number;
}

/**
 * Deterministic in-memory Redis substitute strictly for Vitest unit/integration tests.
 */
export class InMemorySlotLockRedis implements SlotLockRedisClient {
  private readonly store = new Map<string, MemoryEntry>();
  private nowMs: () => number;

  constructor(nowMs: () => number = () => Date.now()) {
    this.nowMs = nowMs;
  }

  private pruneIfExpired(key: string): MemoryEntry | null {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }
    if (this.nowMs() >= entry.expiresAtMs) {
      this.store.delete(key);
      return null;
    }
    return entry;
  }

  async setNxEx(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const existing = this.pruneIfExpired(key);
    if (existing) {
      return false;
    }
    const safeTtl = Math.max(1, Math.trunc(ttlSeconds));
    this.store.set(key, {
      value,
      expiresAtMs: this.nowMs() + safeTtl * 1000,
    });
    return true;
  }

  async ttl(key: string): Promise<number> {
    const existing = this.pruneIfExpired(key);
    if (!existing) {
      return -2;
    }
    const remainingSeconds = Math.ceil((existing.expiresAtMs - this.nowMs()) / 1000);
    return remainingSeconds > 0 ? remainingSeconds : 1;
  }

  async get(key: string): Promise<string | null> {
    const existing = this.pruneIfExpired(key);
    return existing ? existing.value : null;
  }

  async mget(keys: readonly string[]): Promise<Array<string | null>> {
    return keys.map((key) => {
      const existing = this.pruneIfExpired(key);
      return existing ? existing.value : null;
    });
  }

  async del(key: string): Promise<number> {
    const existed = this.pruneIfExpired(key) !== null;
    this.store.delete(key);
    return existed ? 1 : 0;
  }

  async evalCompareAndDelete(
    key: string,
    expectedValue: string,
  ): Promise<boolean> {
    const existing = this.pruneIfExpired(key);
    if (!existing || existing.value !== expectedValue) {
      return false;
    }
    this.store.delete(key);
    return true;
  }

  clear(): void {
    this.store.clear();
  }
}

class UpstashRestSlotLockRedis implements SlotLockRedisClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async execCommand<T>(command: Array<string | number>): Promise<T> {
    const normalizedUrl = this.baseUrl.replace(/\/+$/, "");
    const response = await fetch(normalizedUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
    });

    if (!response.ok) {
      throw new Error(`Upstash Redis REST error: HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      result?: T;
      error?: string;
    };
    if (payload.error) {
      throw new Error(`Upstash Redis command error: ${payload.error}`);
    }
    return payload.result as T;
  }

  async setNxEx(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.execCommand<string | null>([
      "SET",
      key,
      value,
      "NX",
      "EX",
      Math.max(1, Math.trunc(ttlSeconds)),
    ]);
    return result === "OK";
  }

  async ttl(key: string): Promise<number> {
    const result = await this.execCommand<number>(["TTL", key]);
    return Number(result);
  }

  async get(key: string): Promise<string | null> {
    return this.execCommand<string | null>(["GET", key]);
  }

  async mget(keys: readonly string[]): Promise<Array<string | null>> {
    if (keys.length === 0) {
      return [];
    }
    const result = await this.execCommand<Array<string | null>>(["MGET", ...keys]);
    return Array.isArray(result) ? result : keys.map(() => null);
  }

  async del(key: string): Promise<number> {
    const result = await this.execCommand<number>(["DEL", key]);
    return Number(result);
  }

  async evalCompareAndDelete(
    key: string,
    expectedValue: string,
  ): Promise<boolean> {
    const result = await this.execCommand<number>([
      "EVAL",
      RELEASE_LOCK_LUA_SCRIPT,
      1,
      key,
      expectedValue,
    ]);
    return Number(result) === 1;
  }
}

class IoRedisSlotLockClient implements SlotLockRedisClient {
  private readonly redis: Redis;

  constructor(redisUrl: string) {
    this.redis = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      lazyConnect: true,
    });
  }

  async setNxEx(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.redis.set(
      key,
      value,
      "EX",
      Math.max(1, Math.trunc(ttlSeconds)),
      "NX",
    );
    return result === "OK";
  }

  async ttl(key: string): Promise<number> {
    return this.redis.ttl(key);
  }

  async get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  async mget(keys: readonly string[]): Promise<Array<string | null>> {
    if (keys.length === 0) {
      return [];
    }
    return this.redis.mget(...keys);
  }

  async del(key: string): Promise<number> {
    return this.redis.del(key);
  }

  async evalCompareAndDelete(
    key: string,
    expectedValue: string,
  ): Promise<boolean> {
    const result = await this.redis.eval(
      RELEASE_LOCK_LUA_SCRIPT,
      1,
      key,
      expectedValue,
    );
    return Number(result) === 1;
  }
}

interface GlobalRedisState {
  __playosRedisClient?: SlotLockRedisClient;
}

const globalForRedis = globalThis as typeof globalThis & GlobalRedisState;

export function createRedisSlotLockClient(
  rawEnv: NodeJS.ProcessEnv = process.env,
): SlotLockRedisClient {
  if (
    rawEnv.PLAYOS_USE_IN_MEMORY_REDIS === "1" &&
    rawEnv.APP_ENV !== "production"
  ) {
    return new InMemorySlotLockRedis();
  }

  if (rawEnv.UPSTASH_REDIS_REST_URL && rawEnv.UPSTASH_REDIS_REST_TOKEN) {
    return new UpstashRestSlotLockRedis(
      rawEnv.UPSTASH_REDIS_REST_URL,
      rawEnv.UPSTASH_REDIS_REST_TOKEN,
    );
  }

  if (rawEnv.REDIS_URL) {
    return new IoRedisSlotLockClient(rawEnv.REDIS_URL);
  }

  if (rawEnv.APP_ENV === "production") {
    throw new Error(
      "Redis configuration missing in production: set UPSTASH_REDIS_REST_URL/TOKEN or REDIS_URL.",
    );
  }

  return new InMemorySlotLockRedis();
}

export function getSlotLockRedisClient(): SlotLockRedisClient {
  if (globalForRedis.__playosRedisClient) {
    return globalForRedis.__playosRedisClient;
  }
  const client = createRedisSlotLockClient();
  globalForRedis.__playosRedisClient = client;
  return client;
}
