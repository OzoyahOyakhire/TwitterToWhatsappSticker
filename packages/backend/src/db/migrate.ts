import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Database } from "./client";

/** `packages/backend/drizzle`, independent of the current working directory. */
export const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** Apply all pending SQL migrations (idempotent; Drizzle tracks applied ones). */
export async function runMigrations(db: Database, migrationsFolder: string = DEFAULT_MIGRATIONS_FOLDER): Promise<void> {
  await migrate(db, { migrationsFolder });
}
