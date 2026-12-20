import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import { parseEnv } from "./env";
import * as schema from "./schema";

export type DbSchema = typeof schema;
export type DbClient = PostgresJsDatabase<DbSchema>;

interface GlobalDbState {
  __playosSql?: Sql;
  __playosDb?: DbClient;
}

const globalForDb = globalThis as typeof globalThis & GlobalDbState;

/**
 * Creates a Drizzle PostgreSQL client strictly from Zod-validated environment variables.
 * Uses `prepare: false` for compatibility with Supabase PgBouncer transaction pooling.
 */
export function createDbClient(rawEnv: NodeJS.ProcessEnv = process.env): {
  db: DbClient;
  sql: Sql;
} {
  const env = parseEnv(rawEnv);
  const sql = postgres(env.DATABASE_URL, {
    prepare: false,
    max: env.APP_ENV === "production" ? 10 : 5,
  });
  const db = drizzle(sql, { schema });
  return { db, sql };
}

/**
 * Returns the lazily initialized Drizzle PostgreSQL client singleton.
 */
export function getDb(): DbClient {
  if (globalForDb.__playosDb) {
    return globalForDb.__playosDb;
  }

  const { db, sql } = createDbClient();
  globalForDb.__playosSql = sql;
  globalForDb.__playosDb = db;
  return db;
}

/**
 * Gracefully closes the cached PostgreSQL connection pool.
 */
export async function closeDb(): Promise<void> {
  if (globalForDb.__playosSql) {
    await globalForDb.__playosSql.end({ timeout: 5 });
    globalForDb.__playosSql = undefined;
    globalForDb.__playosDb = undefined;
  }
}
