import { describe, expect, it, vi } from "vitest";
import {
  InMemoryOtpStore,
  OtpRateLimitError,
  OtpService,
  hashOtp,
  otpRedisKey,
  type OtpProvider,
} from "../otp-provider";
import {
  buildLogoutCookieOptions,
  buildSessionCookieOptions,
  signSessionToken,
  verifySessionToken,
} from "../session";

describe("OtpService & Redis sliding-window rate limiter", () => {
  const phone = "+919876543210";

  it("stores SHA-256 hashed OTP (never plaintext) and verifies once before deleting", async () => {
    let currentTimeMs = 1_700_000_000_000;
    const store = new InMemoryOtpStore(() => currentTimeMs);
    const sentOtps: string[] = [];
    const provider: OtpProvider = {
      sendOtp: vi.fn(async ({ otp }) => {
        sentOtps.push(otp);
        return { providerMessageId: "msg_1" };
      }),
    };

    const service = new OtpService({
      store,
      provider,
      getTtlSeconds: async () => 300,
      generateOtp: () => "482910",
    });

    await service.sendOtp(phone);

    expect(sentOtps).toEqual(["482910"]);
    const rawStored = await store.get(otpRedisKey(phone));
    expect(rawStored).toBe(hashOtp(phone, "482910"));
    expect(rawStored).not.toContain("482910");

    // Wrong OTP fails cleanly without consuming the stored OTP
    expect(await service.verifyOtp(phone, "000000")).toBe(false);

    // Correct OTP succeeds and consumes the OTP (replay rejected)
    expect(await service.verifyOtp(phone, "482910")).toBe(true);
    expect(await service.verifyOtp(phone, "482910")).toBe(false);

    currentTimeMs += 1;
  });

  it("rejects expired OTP after TTL elapses", async () => {
    let currentTimeMs = 1_700_000_000_000;
    const store = new InMemoryOtpStore(() => currentTimeMs);
    const provider: OtpProvider = {
      sendOtp: async () => ({ providerMessageId: "msg_exp" }),
    };

    const service = new OtpService({
      store,
      provider,
      getTtlSeconds: async () => 300,
      generateOtp: () => "123456",
    });

    await service.sendOtp(phone);
    currentTimeMs += 300_000; // advance exactly 300s

    expect(await service.verifyOtp(phone, "123456")).toBe(false);
  });

  it("enforces sliding-window rate limit returning 429 on 4th request within 10 minutes", async () => {
    let currentTimeMs = 1_700_000_000_000;
    const store = new InMemoryOtpStore(() => currentTimeMs);
    const provider: OtpProvider = {
      sendOtp: async () => ({ providerMessageId: "msg_rl" }),
    };

    const service = new OtpService({
      store,
      provider,
      getTtlSeconds: async () => 300,
    });

    await service.sendOtp(phone);
    currentTimeMs += 60_000;
    await service.sendOtp(phone);
    currentTimeMs += 60_000;
    await service.sendOtp(phone);

    // 4th attempt within 10 minutes must throw OtpRateLimitError (HTTP 429)
    await expect(service.sendOtp(phone)).rejects.toMatchObject({
      status: 429,
      code: "TOO_MANY_REQUESTS",
    });

    try {
      await service.sendOtp(phone);
    } catch (err) {
      expect(err).toBeInstanceOf(OtpRateLimitError);
      expect((err as OtpRateLimitError).retryAfterSeconds).toBeGreaterThan(0);
    }

    // Advance past 10-minute sliding window from first request -> allowed again
    currentTimeMs = 1_700_000_000_000 + 601_000;
    await expect(service.sendOtp(phone)).resolves.toMatchObject({
      ttlSeconds: 300,
    });
  });
});

describe("session token signing, verification & cookie options", () => {
  const testSecret = "test-only-session-secret-minimum-32-characters";
  const userId = "e5b8d9a4-2394-4d82-8bc2-a65c27636e01";

  it("signs and verifies valid session tokens", async () => {
    const token = await signSessionToken(
      { userId, phone: "+919876543210", role: "venue_owner" },
      { secret: testSecret, ttlSeconds: 3600, nowSeconds: 1_700_000_000 },
    );

    const payload = await verifySessionToken(token, {
      secret: testSecret,
      nowSeconds: 1_700_000_100,
    });

    expect(payload).toEqual({
      userId,
      phone: "+919876543210",
      role: "venue_owner",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });
  });

  it("rejects tampered or expired session tokens", async () => {
    const token = await signSessionToken(
      { userId, phone: "+919876543210", role: "player" },
      { secret: testSecret, ttlSeconds: 60, nowSeconds: 1_700_000_000 },
    );

    const tampered = `${token.slice(0, -1)}X`;
    expect(
      await verifySessionToken(tampered, {
        secret: testSecret,
        nowSeconds: 1_700_000_010,
      }),
    ).toBeNull();

    expect(
      await verifySessionToken(token, {
        secret: testSecret,
        nowSeconds: 1_700_000_060,
      }),
    ).toBeNull();
  });

  it("configures HttpOnly, SameSite=Lax, and production Secure cookie options", () => {
    const prevAppEnv = process.env.APP_ENV;
    process.env.APP_ENV = "production";
    try {
      const opts = buildSessionCookieOptions();
      expect(opts.httpOnly).toBe(true);
      expect(opts.secure).toBe(true);
      expect(opts.sameSite).toBe("lax");
      expect(opts.path).toBe("/");
      expect(buildLogoutCookieOptions().maxAge).toBe(0);
    } finally {
      if (prevAppEnv === undefined) {
        delete process.env.APP_ENV;
      } else {
        process.env.APP_ENV = prevAppEnv;
      }
    }
  });
});
