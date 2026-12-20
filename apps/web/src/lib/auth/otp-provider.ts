import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import Redis from "ioredis";
import { getDb, platformConfigs } from "@playos/db";

export const OTP_DEFAULT_TTL_SECONDS = 300;
export const OTP_RATE_LIMIT_MAX_REQUESTS = 3;
export const OTP_RATE_LIMIT_WINDOW_SECONDS = 600; // 10 minutes

export interface OtpDispatchParams {
  phone: string;
  otp: string;
  ttlSeconds: number;
}

export interface OtpDispatchResult {
  providerMessageId: string;
}

export interface OtpProvider {
  sendOtp(params: OtpDispatchParams): Promise<OtpDispatchResult>;
}

/**
 * Development/test console OTP provider. Never emits OTPs in production.
 */
export class ConsoleOtpProvider implements OtpProvider {
  async sendOtp(params: OtpDispatchParams): Promise<OtpDispatchResult> {
    if (process.env.APP_ENV === "production") {
      throw new Error("ConsoleOtpProvider cannot be used in production");
    }
    const maskedPhone = `${params.phone.slice(0, 6)}****${params.phone.slice(-2)}`;
    if (process.env.NODE_ENV !== "test") {
      console.info(
        `[ConsoleOtpProvider] Dispatched OTP to ${maskedPhone} (TTL ${params.ttlSeconds}s)`,
      );
    }
    return {
      providerMessageId: `mock_otp_${Date.now()}`,
    };
  }
}

/**
 * Production Meta WhatsApp Cloud API OTP provider using environment credentials only.
 */
export class MetaWhatsAppOtpProvider implements OtpProvider {
  private readonly accessToken: string;
  private readonly phoneNumberId: string;

  constructor(options?: { accessToken?: string; phoneNumberId?: string }) {
    const accessToken = options?.accessToken ?? process.env.WHATSAPP_CLOUD_API_TOKEN;
    const phoneNumberId = options?.phoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!accessToken || !phoneNumberId) {
      throw new Error(
        "WHATSAPP_CLOUD_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID are required for MetaWhatsAppOtpProvider",
      );
    }
    this.accessToken = accessToken;
    this.phoneNumberId = phoneNumberId;
  }

  async sendOtp(params: OtpDispatchParams): Promise<OtpDispatchResult> {
    const endpoint = `https://graph.facebook.com/v20.0/${this.phoneNumberId}/messages`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: params.phone.replace("+", ""),
        type: "template",
        template: {
          name: "playos_otp_auth",
          language: { code: "en" },
          components: [
            {
              type: "body",
              parameters: [{ type: "text", text: params.otp }],
            },
          ],
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Meta WhatsApp OTP dispatch failed with status ${response.status}`);
    }

    const body = (await response.json()) as {
      messages?: Array<{ id?: string }>;
    };
    return {
      providerMessageId: body.messages?.[0]?.id ?? `wa_otp_${Date.now()}`,
    };
  }
}

export function createOtpProvider(): OtpProvider {
  if (
    process.env.NOTIFICATION_PROVIDER === "meta_whatsapp" ||
    process.env.APP_ENV === "production"
  ) {
    return new MetaWhatsAppOtpProvider();
  }
  return new ConsoleOtpProvider();
}

export interface OtpRedisStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  /**
   * Records an attempt in a sliding window and returns the current count plus
   * remaining retry seconds if the limit is exceeded.
   */
  consumeRateLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number,
    nowMs?: number,
  ): Promise<{ allowed: boolean; count: number; retryAfterSeconds: number }>;
}

/**
 * In-memory OTP & sliding-window store strictly for unit tests and local dev without Redis.
 */
export class InMemoryOtpStore implements OtpRedisStore {
  private readonly values = new Map<string, { value: string; expiresAtMs: number }>();
  private readonly rateWindows = new Map<string, number[]>();
  private readonly nowFn: () => number;

  constructor(nowFn: () => number = () => Date.now()) {
    this.nowFn = nowFn;
  }

  async get(key: string): Promise<string | null> {
    const entry = this.values.get(key);
    if (!entry) return null;
    if (this.nowFn() >= entry.expiresAtMs) {
      this.values.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.values.set(key, {
      value,
      expiresAtMs: this.nowFn() + ttlSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    this.values.delete(key);
  }

  async consumeRateLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number,
    nowMs: number = this.nowFn(),
  ): Promise<{ allowed: boolean; count: number; retryAfterSeconds: number }> {
    const windowStartMs = nowMs - windowSeconds * 1000;
    const timestamps = (this.rateWindows.get(key) ?? []).filter(
      (ts) => ts > windowStartMs,
    );

    if (timestamps.length >= maxRequests) {
      const oldest = timestamps[0] ?? nowMs;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + windowSeconds * 1000 - nowMs) / 1000),
      );
      this.rateWindows.set(key, timestamps);
      return { allowed: false, count: timestamps.length, retryAfterSeconds };
    }

    timestamps.push(nowMs);
    this.rateWindows.set(key, timestamps);
    return { allowed: true, count: timestamps.length, retryAfterSeconds: 0 };
  }
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxRequests = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, nowMs - windowMs)
local count = redis.call('ZCARD', key)
if count >= maxRequests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestTs = tonumber(oldest[2]) or nowMs
  local retryAfter = math.max(1, math.ceil((oldestTs + windowMs - nowMs) / 1000))
  return {0, count, retryAfter}
end

redis.call('ZADD', key, nowMs, member)
redis.call('PEXPIRE', key, windowMs)
return {1, count + 1, 0}
`;

export class IoredisOtpStore implements OtpRedisStore {
  private readonly redis: Redis;

  constructor(redisUrl?: string) {
    const url = redisUrl ?? process.env.REDIS_URL;
    if (!url) {
      throw new Error("REDIS_URL is required for IoredisOtpStore");
    }
    this.redis = new Redis(url, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: false,
    });
  }

  async get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, value, "EX", ttlSeconds);
  }

  async del(key: string): Promise<void> {
    await this.redis.del(key);
  }

  async consumeRateLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number,
    nowMs: number = Date.now(),
  ): Promise<{ allowed: boolean; count: number; retryAfterSeconds: number }> {
    const member = `${nowMs}-${randomInt(100_000, 999_999)}`;
    const result = (await this.redis.eval(
      SLIDING_WINDOW_LUA,
      1,
      key,
      String(nowMs),
      String(windowSeconds * 1000),
      String(maxRequests),
      member,
    )) as [number, number, number];

    return {
      allowed: result[0] === 1,
      count: Number(result[1]),
      retryAfterSeconds: Number(result[2]),
    };
  }
}

export class OtpRateLimitError extends Error {
  readonly status = 429;
  readonly code = "TOO_MANY_REQUESTS";
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(
      `Too many OTP requests. Please retry after ${retryAfterSeconds} seconds.`,
    );
    this.name = "OtpRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function otpRedisKey(phone: string): string {
  return `otp:${phone}`;
}

export function otpRateLimitRedisKey(phone: string): string {
  return `otp:rate:${phone}`;
}

export function hashOtp(phone: string, otp: string): string {
  return createHash("sha256").update(`${phone}:${otp}`).digest("hex");
}

export function generateSixDigitOtp(): string {
  const devFixedOtp = process.env.DEV_FIXED_OTP?.trim();
  if (
    devFixedOtp &&
    /^\d{6}$/.test(devFixedOtp) &&
    process.env.APP_ENV !== "production" &&
    process.env.NOTIFICATION_PROVIDER !== "meta_whatsapp"
  ) {
    return devFixedOtp;
  }
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/**
 * Fetches OTP TTL from PostgreSQL `platform_configs` (`otp_ttl_seconds`),
 * falling back to 300s if DB is not configured or row is absent.
 */
export async function resolveOtpTtlSecondsFromDb(): Promise<number> {
  if (!process.env.DATABASE_URL) {
    return OTP_DEFAULT_TTL_SECONDS;
  }
  try {
    const db = getDb();
    const rows = await db
      .select({ valueJson: platformConfigs.valueJson })
      .from(platformConfigs)
      .where(eq(platformConfigs.key, "otp_ttl_seconds"))
      .limit(1);
    const val = rows[0]?.valueJson;
    if (typeof val === "number" && Number.isInteger(val) && val > 0) {
      return val;
    }
  } catch {
    return OTP_DEFAULT_TTL_SECONDS;
  }
  return OTP_DEFAULT_TTL_SECONDS;
}

export interface OtpServiceDeps {
  store: OtpRedisStore;
  provider: OtpProvider;
  getTtlSeconds?: () => Promise<number>;
  generateOtp?: () => string;
}

export class OtpService {
  private readonly store: OtpRedisStore;
  private readonly provider: OtpProvider;
  private readonly getTtlSeconds: () => Promise<number>;
  private readonly generateOtp: () => string;

  constructor(deps: OtpServiceDeps) {
    this.store = deps.store;
    this.provider = deps.provider;
    this.getTtlSeconds = deps.getTtlSeconds ?? resolveOtpTtlSecondsFromDb;
    this.generateOtp = deps.generateOtp ?? generateSixDigitOtp;
  }

  async sendOtp(phone: string): Promise<{ ttlSeconds: number; providerMessageId: string }> {
    const rateCheck = await this.store.consumeRateLimit(
      otpRateLimitRedisKey(phone),
      OTP_RATE_LIMIT_MAX_REQUESTS,
      OTP_RATE_LIMIT_WINDOW_SECONDS,
    );

    if (!rateCheck.allowed) {
      throw new OtpRateLimitError(rateCheck.retryAfterSeconds);
    }

    const ttlSeconds = await this.getTtlSeconds();
    const otp = this.generateOtp();
    const hashed = hashOtp(phone, otp);

    await this.store.set(otpRedisKey(phone), hashed, ttlSeconds);
    const dispatch = await this.provider.sendOtp({ phone, otp, ttlSeconds });

    return {
      ttlSeconds,
      providerMessageId: dispatch.providerMessageId,
    };
  }

  async verifyOtp(phone: string, otp: string): Promise<boolean> {
    const storedHash = await this.store.get(otpRedisKey(phone));
    if (!storedHash) {
      return false;
    }

    const candidateHash = hashOtp(phone, otp);
    const storedBuf = Buffer.from(storedHash, "hex");
    const candidateBuf = Buffer.from(candidateHash, "hex");
    if (storedBuf.length !== candidateBuf.length) {
      return false;
    }

    const matches = timingSafeEqual(storedBuf, candidateBuf);
    if (!matches) {
      return false;
    }

    await this.store.del(otpRedisKey(phone));
    return true;
  }
}

let sharedDefaultOtpStore: OtpRedisStore | null = null;

export function getDefaultOtpService(): OtpService {
  const useInMemory =
    process.env.PLAYOS_USE_IN_MEMORY_REDIS === "1" &&
    process.env.APP_ENV !== "production";

  if (!sharedDefaultOtpStore) {
    sharedDefaultOtpStore =
      process.env.REDIS_URL && !useInMemory
        ? new IoredisOtpStore(process.env.REDIS_URL)
        : new InMemoryOtpStore();
  }
  return new OtpService({
    store: sharedDefaultOtpStore,
    provider: createOtpProvider(),
  });
}
