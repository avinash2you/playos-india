import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DbModule from "@playos/db";
import * as schema from "@playos/db";
import type * as OtpProviderModule from "@/lib/auth/otp-provider";
import {
  InMemoryOtpStore,
  OtpService,
  type OtpProvider,
} from "@/lib/auth/otp-provider";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";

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
let currentOtpStore: InMemoryOtpStore;
let lastDispatchedOtp = "";

vi.mock("@playos/db", async () => {
  const actual = await vi.importActual<typeof DbModule>("@playos/db");
  return {
    ...actual,
    getDb: () => testDb,
  };
});

vi.mock("@/lib/auth/otp-provider", async () => {
  const actual = await vi.importActual<typeof OtpProviderModule>(
    "@/lib/auth/otp-provider",
  );
  const provider: OtpProvider = {
    sendOtp: async ({ otp }) => {
      lastDispatchedOtp = otp;
      return { providerMessageId: "test_msg_id" };
    },
  };
  return {
    ...actual,
    getDefaultOtpService: () =>
      new OtpService({
        store: currentOtpStore,
        provider,
        getTtlSeconds: async () => 300,
        generateOtp: () => "654321",
      }),
  };
});

import { POST as logoutPost } from "../logout/route";
import { POST as sendOtpPost } from "../otp/send/route";
import { POST as verifyOtpPost } from "../otp/verify/route";

describe("Auth API Route Handlers (/api/auth/otp/send, otp/verify, logout)", () => {
  const prevSessionSecret = process.env.SESSION_SECRET;

  beforeAll(async () => {
    process.env.SESSION_SECRET = "test-auth-routes-session-secret-32chars";
    testPg = new PGlite();
    const coreSql = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../../../packages/db/migrations/0001_core_tables.sql",
      ),
      "utf8",
    );
    await testPg.exec(prepareCoreSqlForPglite(coreSql));
    testDb = drizzle(testPg, { schema });
  });

  afterAll(async () => {
    await testPg.close();
    if (prevSessionSecret === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = prevSessionSecret;
    }
  });

  beforeEach(async () => {
    currentOtpStore = new InMemoryOtpStore();
    lastDispatchedOtp = "";
    await testPg.exec("TRUNCATE TABLE users CASCADE;");
  });

  it("rejects malformed phone on otp/send with 400 standardized error envelope", async () => {
    const req = new Request("http://localhost/api/auth/otp/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "9876543210" }),
    });

    const res = await sendOtpPost(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("auto-creates first-time player in PostgreSQL and sets HttpOnly SameSite=Lax cookie", async () => {
    const sendRes = await sendOtpPost(
      new Request("http://localhost/api/auth/otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "+919876543210" }),
      }),
    );
    expect(sendRes.status).toBe(200);
    expect(lastDispatchedOtp).toBe("654321");

    const verifyRes = await verifyOtpPost(
      new Request("http://localhost/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "+919876543210", otp: "654321" }),
      }),
    );

    expect(verifyRes.status).toBe(200);
    const body = await verifyRes.json();
    expect(body.success).toBe(true);
    expect(body.user.phone).toBe("+919876543210");
    expect(body.user.role).toBe("player");

    const setCookie = verifyRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");

    const tokenMatch = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
    expect(tokenMatch?.[1]).toBeTruthy();
    const session = await verifySessionToken(tokenMatch![1]!);
    expect(session?.role).toBe("player");
    expect(session?.userId).toBe(body.user.id);
  });

  it("preserves existing DB role (venue_owner/venue_staff/admin) for returning users", async () => {
    await testDb.insert(schema.users).values({
      phone: "+919988776655",
      fullName: "Venue Owner",
      role: "venue_owner",
    });

    await sendOtpPost(
      new Request("http://localhost/api/auth/otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "+919988776655" }),
      }),
    );

    const verifyRes = await verifyOtpPost(
      new Request("http://localhost/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "+919988776655", otp: "654321" }),
      }),
    );

    expect(verifyRes.status).toBe(200);
    const body = await verifyRes.json();
    expect(body.user.role).toBe("venue_owner");
  });

  it("returns 401 standardized error envelope on invalid OTP and 429 on rate limit", async () => {
    const phone = "+919111222333";

    for (let i = 0; i < 3; i += 1) {
      const okRes = await sendOtpPost(
        new Request("http://localhost/api/auth/otp/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone }),
        }),
      );
      expect(okRes.status).toBe(200);
    }

    const rateLimitedRes = await sendOtpPost(
      new Request("http://localhost/api/auth/otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      }),
    );
    expect(rateLimitedRes.status).toBe(429);
    const rateBody = await rateLimitedRes.json();
    expect(rateBody.error.code).toBe("TOO_MANY_REQUESTS");

    const invalidVerifyRes = await verifyOtpPost(
      new Request("http://localhost/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, otp: "000000" }),
      }),
    );
    expect(invalidVerifyRes.status).toBe(401);
    const invalidBody = await invalidVerifyRes.json();
    expect(invalidBody.error.code).toBe("UNAUTHORIZED");
  });

  it("clears session cookie on POST /api/auth/logout", async () => {
    const res = await logoutPost();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(setCookie.toLowerCase()).toContain("max-age=0");
  });
});
