import crypto from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { bookings, type AnyPlayosDb, type DbClient } from "@playos/db";

export interface ExpireHoldsResult {
  expiredCount: number;
  expiredIds: string[];
}

/**
 * Transitions abandoned `pending_payment` bookings whose `expires_at` timestamp has passed
 * into `expired`, releasing `unique_active_court_slot` in PostgreSQL.
 */
export async function expireOrphanedPendingHolds(
  db: DbClient | AnyPlayosDb,
  now: Date = new Date(),
): Promise<ExpireHoldsResult> {
  const expiredRows = await db
    .update(bookings)
    .set({ status: "expired" })
    .where(
      and(
        eq(bookings.status, "pending_payment"),
        lt(bookings.expiresAt, now),
      ),
    )
    .returning({ id: bookings.id });

  return {
    expiredCount: expiredRows.length,
    expiredIds: expiredRows.map((row) => row.id),
  };
}

/**
 * Validates `Authorization: Bearer <CRON_SECRET>` using constant-time comparison.
 */
export function verifyCronBearerToken(
  request: Request,
  rawEnv: NodeJS.ProcessEnv = process.env,
): boolean {
  const expectedSecret = rawEnv.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return false;
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }

  const providedToken = authHeader.slice("Bearer ".length).trim();
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  const providedBuf = Buffer.from(providedToken, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
