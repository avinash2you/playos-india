import { readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseDotenv } from "dotenv";
import { describe, expect, it } from "vitest";
import { createDbClient } from "../client";
import {
  ProductionDatabaseGuardError,
  assertNonProductionDatabase,
  parseEnv,
} from "../env";

const baseDevEnv: NodeJS.ProcessEnv = {
  APP_ENV: "development",
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://postgres:devpass@db.dev-project.supabase.co:5432/postgres",
  REDIS_URL: "rediss://default:devpass@dev-redis.upstash.io:6379",
  PAYMENT_PROVIDER: "mock",
  NOTIFICATION_PROVIDER: "mock",
};

const baseProdEnv: NodeJS.ProcessEnv = {
  APP_ENV: "production",
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://postgres:prodpass@db.prod-project.supabase.co:5432/postgres",
  SUPABASE_URL: "https://prod-project.supabase.co",
  SUPABASE_ANON_KEY: "prod-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "prod-service-role-key",
  REDIS_URL: "rediss://default:prodpass@prod-redis.upstash.io:6379",
  UPSTASH_REDIS_REST_URL: "https://prod-redis.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "prod-rest-token",
  SESSION_SECRET: "prod-session-secret-with-at-least-32-chars",
  QR_HMAC_SECRET: "prod-qr-hmac-secret-with-at-least-32-chars",
  CRON_SECRET: "prod-cron-secret-16",
  PAYMENT_PROVIDER: "razorpay",
  RAZORPAY_KEY_ID: "rzp_live_1234567890",
  RAZORPAY_KEY_SECRET: "prod-rzp-secret",
  RAZORPAY_WEBHOOK_SECRET: "prod-rzp-webhook-secret",
  RAZORPAYX_ACCOUNT_NUMBER: "2323230000000000",
  NOTIFICATION_PROVIDER: "meta_whatsapp",
  WHATSAPP_CLOUD_API_TOKEN: "prod-wa-token",
  WHATSAPP_PHONE_NUMBER_ID: "123456789012345",
};

describe("assertNonProductionDatabase", () => {
  it("throws ProductionDatabaseGuardError when APP_ENV=production", () => {
    expect(() =>
      assertNonProductionDatabase({
        APP_ENV: "production",
        NODE_ENV: "development",
      }),
    ).toThrow(ProductionDatabaseGuardError);
  });

  it("throws ProductionDatabaseGuardError when NODE_ENV=production", () => {
    expect(() =>
      assertNonProductionDatabase({
        APP_ENV: "development",
        NODE_ENV: "production",
      }),
    ).toThrow(ProductionDatabaseGuardError);
  });

  it("throws ProductionDatabaseGuardError on unrecognized APP_ENV values", () => {
    expect(() =>
      assertNonProductionDatabase({
        APP_ENV: "prod",
        NODE_ENV: "development",
      }),
    ).toThrow(ProductionDatabaseGuardError);
  });

  it("passes in development and test modes", () => {
    expect(() =>
      assertNonProductionDatabase({
        APP_ENV: "development",
        NODE_ENV: "development",
      }),
    ).not.toThrow();

    expect(() =>
      assertNonProductionDatabase({
        APP_ENV: "development",
        NODE_ENV: "test",
      }),
    ).not.toThrow();

    expect(() =>
      assertNonProductionDatabase({
        APP_ENV: "staging",
        NODE_ENV: "test",
      }),
    ).not.toThrow();

    expect(() =>
      assertNonProductionDatabase({
        NODE_ENV: "test",
      }),
    ).not.toThrow();
  });
});

describe("parseEnv and DB client isolation", () => {
  it("validates isolated Dev DB environment configuration", () => {
    const env = parseEnv(baseDevEnv);
    expect(env.APP_ENV).toBe("development");
    expect(env.DATABASE_URL).toBe(baseDevEnv.DATABASE_URL);
    expect(env.REDIS_URL).toBe(baseDevEnv.REDIS_URL);
  });

  it("validates isolated Prod DB environment configuration", () => {
    const env = parseEnv(baseProdEnv);
    expect(env.APP_ENV).toBe("production");
    expect(env.PAYMENT_PROVIDER).toBe("razorpay");
    expect(env.NOTIFICATION_PROVIDER).toBe("meta_whatsapp");
  });

  it("rejects missing DATABASE_URL, missing REDIS_URL, or invalid APP_ENV", () => {
    expect(() =>
      parseEnv({
        ...baseDevEnv,
        DATABASE_URL: undefined,
      }),
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      parseEnv({
        ...baseDevEnv,
        REDIS_URL: undefined,
      }),
    ).toThrow(/REDIS_URL/);

    expect(() =>
      parseEnv({
        ...baseDevEnv,
        APP_ENV: "local",
      }),
    ).toThrow(/APP_ENV/);
  });

  it("rejects live Razorpay keys in development and test Razorpay keys in production", () => {
    expect(() =>
      parseEnv({
        ...baseDevEnv,
        RAZORPAY_KEY_ID: "rzp_live_accidental",
      }),
    ).toThrow(/RAZORPAY_KEY_ID/);

    expect(() =>
      parseEnv({
        ...baseProdEnv,
        RAZORPAY_KEY_ID: "rzp_test_accidental",
      }),
    ).toThrow(/RAZORPAY_KEY_ID/);
  });

  it("creates distinct Drizzle clients from Dev and Prod env without hardcoded URLs", async () => {
    const devClient = createDbClient(baseDevEnv);
    const prodClient = createDbClient(baseProdEnv);

    expect(devClient.db).toBeDefined();
    expect(prodClient.db).toBeDefined();

    await devClient.sql.end({ timeout: 1 });
    await prodClient.sql.end({ timeout: 1 });
  });

  it("validates .env.development.example and .env.production.example templates", () => {
    const repoRoot = path.resolve(__dirname, "../../../..");
    const devTemplate = parseDotenv(
      readFileSync(path.join(repoRoot, ".env.development.example"), "utf8"),
    );
    const prodTemplate = parseDotenv(
      readFileSync(path.join(repoRoot, ".env.production.example"), "utf8"),
    );

    expect(parseEnv(devTemplate).APP_ENV).toBe("development");
    expect(parseEnv(prodTemplate).APP_ENV).toBe("production");
    expect(() => assertNonProductionDatabase(devTemplate)).not.toThrow();
    expect(() => assertNonProductionDatabase(prodTemplate)).toThrow(
      ProductionDatabaseGuardError,
    );
  });
});
