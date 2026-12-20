import { existsSync } from "node:fs";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { z } from "zod";

export const APP_ENV_VALUES = ["development", "staging", "production"] as const;
export type AppEnv = (typeof APP_ENV_VALUES)[number];

const nonEmptyOptional = z.string().trim().min(1).optional();

const postgresUrlSchema = z
  .string({ required_error: "DATABASE_URL is required" })
  .trim()
  .url("DATABASE_URL must be a valid URL")
  .refine(
    (value) => value.startsWith("postgres://") || value.startsWith("postgresql://"),
    "DATABASE_URL must use postgres:// or postgresql:// scheme",
  );

const redisUrlSchema = z
  .string({ required_error: "REDIS_URL is required" })
  .trim()
  .url("REDIS_URL must be a valid URL")
  .refine(
    (value) => value.startsWith("redis://") || value.startsWith("rediss://"),
    "REDIS_URL must use redis:// or rediss:// scheme",
  );

export const envSchema = z
  .object({
    APP_ENV: z.enum(APP_ENV_VALUES, {
      errorMap: () => ({
        message: "APP_ENV must be one of: development, staging, production",
      }),
    }),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    NEXT_PUBLIC_APP_URL: z.string().trim().url().optional(),

    DATABASE_URL: postgresUrlSchema,
    SUPABASE_URL: z.string().trim().url().optional(),
    SUPABASE_ANON_KEY: nonEmptyOptional,
    SUPABASE_SERVICE_ROLE_KEY: nonEmptyOptional,

    REDIS_URL: redisUrlSchema,
    UPSTASH_REDIS_REST_URL: z.string().trim().url().optional(),
    UPSTASH_REDIS_REST_TOKEN: nonEmptyOptional,

    SESSION_SECRET: z.string().trim().min(32).optional(),
    QR_HMAC_SECRET: z.string().trim().min(32).optional(),
    CRON_SECRET: z.string().trim().min(16).optional(),

    PAYMENT_PROVIDER: z.enum(["mock", "razorpay"]).default("mock"),
    RAZORPAY_KEY_ID: nonEmptyOptional,
    RAZORPAY_KEY_SECRET: nonEmptyOptional,
    RAZORPAY_WEBHOOK_SECRET: nonEmptyOptional,
    RAZORPAYX_ACCOUNT_NUMBER: nonEmptyOptional,

    NOTIFICATION_PROVIDER: z.enum(["mock", "meta_whatsapp"]).default("mock"),
    WHATSAPP_CLOUD_API_TOKEN: nonEmptyOptional,
    WHATSAPP_PHONE_NUMBER_ID: nonEmptyOptional,
    WHATSAPP_BUSINESS_ACCOUNT_ID: nonEmptyOptional,
  })
  .superRefine((env, ctx) => {
    const requireField = (field: keyof typeof env, message: string) => {
      if (!env[field]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message,
        });
      }
    };

    if (env.APP_ENV === "development" && env.RAZORPAY_KEY_ID?.startsWith("rzp_live_")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["RAZORPAY_KEY_ID"],
        message: "Live Razorpay key (rzp_live_) is forbidden when APP_ENV=development",
      });
    }

    if (env.PAYMENT_PROVIDER === "razorpay" || env.APP_ENV === "production") {
      requireField("RAZORPAY_KEY_ID", "RAZORPAY_KEY_ID is required for Razorpay/production");
      requireField(
        "RAZORPAY_KEY_SECRET",
        "RAZORPAY_KEY_SECRET is required for Razorpay/production",
      );
      requireField(
        "RAZORPAY_WEBHOOK_SECRET",
        "RAZORPAY_WEBHOOK_SECRET is required for Razorpay/production",
      );
      requireField(
        "RAZORPAYX_ACCOUNT_NUMBER",
        "RAZORPAYX_ACCOUNT_NUMBER is required for Razorpay/production",
      );
    }

    if (env.APP_ENV === "production") {
      if (env.RAZORPAY_KEY_ID?.startsWith("rzp_test_")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["RAZORPAY_KEY_ID"],
          message: "Test Razorpay key (rzp_test_) is forbidden when APP_ENV=production",
        });
      }
      requireField("SESSION_SECRET", "SESSION_SECRET is required in production");
      requireField("QR_HMAC_SECRET", "QR_HMAC_SECRET is required in production");
      requireField("CRON_SECRET", "CRON_SECRET is required in production");
      requireField("SUPABASE_URL", "SUPABASE_URL is required in production");
      requireField("SUPABASE_ANON_KEY", "SUPABASE_ANON_KEY is required in production");
      requireField(
        "SUPABASE_SERVICE_ROLE_KEY",
        "SUPABASE_SERVICE_ROLE_KEY is required in production",
      );
      requireField(
        "UPSTASH_REDIS_REST_URL",
        "UPSTASH_REDIS_REST_URL is required in production",
      );
      requireField(
        "UPSTASH_REDIS_REST_TOKEN",
        "UPSTASH_REDIS_REST_TOKEN is required in production",
      );
    }

    if (env.NOTIFICATION_PROVIDER === "meta_whatsapp" || env.APP_ENV === "production") {
      requireField(
        "WHATSAPP_CLOUD_API_TOKEN",
        "WHATSAPP_CLOUD_API_TOKEN is required for Meta WhatsApp/production",
      );
      requireField(
        "WHATSAPP_PHONE_NUMBER_ID",
        "WHATSAPP_PHONE_NUMBER_ID is required for Meta WhatsApp/production",
      );
    }
  });

export type DbEnv = z.infer<typeof envSchema>;

/**
 * Thrown when a dev-only seed or destructive test/reset operation is invoked
 * while targeting a production environment.
 */
export class ProductionDatabaseGuardError extends Error {
  constructor(
    message = "SAFETY ABORT: Refusing to run non-production database operation when APP_ENV or NODE_ENV is 'production'.",
  ) {
    super(message);
    this.name = "ProductionDatabaseGuardError";
  }
}

/**
 * Loads an environment file from the monorepo root (or cwd) without overriding
 * variables already present in `process.env`.
 */
export function loadEnvFile(envFileName: string): string | null {
  const repoRootCandidate = path.resolve(__dirname, "../../..", envFileName);
  const cwdCandidate = path.resolve(process.cwd(), envFileName);
  const targetPath = existsSync(repoRootCandidate)
    ? repoRootCandidate
    : existsSync(cwdCandidate)
      ? cwdCandidate
      : null;

  if (!targetPath) {
    return null;
  }

  loadDotenv({ path: targetPath, override: false });
  return targetPath;
}

/**
 * Parses and validates environment variables with Zod without echoing secret values.
 */
export function parseEnv(rawEnv: NodeJS.ProcessEnv = process.env): DbEnv {
  const normalizedEnv: NodeJS.ProcessEnv = { ...rawEnv };
  for (const [key, value] of Object.entries(normalizedEnv)) {
    if (value === "") {
      delete normalizedEnv[key];
    }
  }

  const parsed = envSchema.safeParse(normalizedEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return parsed.data;
}

/**
 * Returns the validated environment configuration from `process.env`.
 */
export function getEnv(rawEnv: NodeJS.ProcessEnv = process.env): DbEnv {
  return parseEnv(rawEnv);
}

/**
 * Aborts immediately if `APP_ENV` or `NODE_ENV` indicates production.
 * Must be invoked at the start of every dev seed or test reset script before any SQL runs.
 */
export function assertNonProductionDatabase(
  rawEnv: NodeJS.ProcessEnv = process.env,
): void {
  const appEnv = rawEnv.APP_ENV?.trim().toLowerCase();
  const nodeEnv = rawEnv.NODE_ENV?.trim().toLowerCase();

  if (appEnv === "production" || nodeEnv === "production") {
    throw new ProductionDatabaseGuardError();
  }

  if (appEnv && appEnv !== "development" && appEnv !== "staging" && appEnv !== "test") {
    throw new ProductionDatabaseGuardError(
      `SAFETY ABORT: Unrecognized APP_ENV '${rawEnv.APP_ENV}' for non-production database operation.`,
    );
  }
}
