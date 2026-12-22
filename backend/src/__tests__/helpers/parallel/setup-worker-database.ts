/**
 * Setup file: runs in each worker before the test file (and so before any
 * application module reads DATABASE_URL) and points it at this pool id's database.
 */
import { inject } from "vitest";
import { workerDatabaseUrl } from "./plan";

const { workers, baseUrl } = inject("testDatabases");
if (workers > 1) {
  process.env.DATABASE_URL = workerDatabaseUrl(baseUrl, Number(process.env.VITEST_POOL_ID));
}
