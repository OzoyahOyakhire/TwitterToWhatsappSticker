import { parseDatabaseConfig } from "../config";
import { createDatabase } from "../db/client";
import { runMigrations } from "../db/migrate";
import { loadRepoEnv } from "../env";

loadRepoEnv();

async function main(): Promise<void> {
  const database = parseDatabaseConfig(process.env);
  const handle = createDatabase(database.url, { ssl: database.ssl, max: 1 });
  try {
    await runMigrations(handle.db);
    console.log("Database migrations applied.");
  } finally {
    await handle.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
