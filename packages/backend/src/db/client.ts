import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

export interface DatabaseHandle {
  db: Database;
  pool: pg.Pool;
  close(): Promise<void>;
}

export interface CreateDatabaseOptions {
  /** Enable TLS (certificates are verified against the system trust store). */
  ssl?: boolean;
  /** Connection pool size. */
  max?: number;
}

/**
 * Create a pooled Postgres connection wrapped with Drizzle. The pool is lazy:
 * no connection is opened until the first query.
 */
export function createDatabase(connectionString: string, options: CreateDatabaseOptions = {}): DatabaseHandle {
  if (!connectionString) throw new Error("createDatabase requires a connection string");
  const pool = new pg.Pool({
    connectionString,
    ssl: options.ssl ? true : undefined,
    max: options.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  // An idle client error (network blip, server restart) must not crash the process.
  pool.on("error", (error) => {
    console.error("[db] idle PostgreSQL client error:", error.message);
  });
  const db = drizzle(pool, { schema });
  return {
    db,
    pool,
    close: async () => {
      await pool.end();
    },
  };
}
