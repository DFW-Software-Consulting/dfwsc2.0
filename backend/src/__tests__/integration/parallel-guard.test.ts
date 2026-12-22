import { sql } from "drizzle-orm";
import { describe, expect, inject, it } from "vitest";
import { db } from "../../db/client";
import {
  databaseDisposition,
  expectedSerialDatabaseName,
  inspectDatabaseUrl,
  workerDatabaseName,
} from "../helpers/parallel/plan";
import { readRequestedWorkers } from "../helpers/parallel/resources";

/**
 * Guards the suite's speed: if more than one worker was asked for (TEST_WORKERS,
 * or CPUs and memory) and Postgres allows it, the run must really be parallel,
 * each worker on its own database. The expectation is computed here, not taken
 * from the harness, so a config change that quietly serialises the suite fails.
 */
describe("parallel test workers", () => {
  it("runs on as many databases as were requested and possible", async () => {
    const plan = inject("testDatabases");
    const { rows } = await db.execute<{ name: string; can_create: boolean }>(sql`
      SELECT current_database() AS name, (rolcreatedb OR rolsuper) AS can_create
      FROM pg_roles WHERE rolname = current_user`);
    const { name, can_create: canCreate } = rows[0];
    // An explicit --maxWorkers / --no-file-parallelism is the caller's own choice.
    const requested = plan.cliWorkers ?? readRequestedWorkers();

    // The other legitimate reasons to be serial, each checked here where it can be.
    const { rows: databases } = await db.execute<{ datname: string; marker: string | null }>(sql`
      SELECT datname, shobj_description(oid, 'pg_database') AS marker FROM pg_database`);
    const blocked =
      inspectDatabaseUrl(plan.baseUrl).problem !== undefined ||
      plan.reason === "another-run" ||
      databases.some((d) => databaseDisposition(d.datname, d.marker, plan.baseName) === "foreign");

    if (requested > 1 && canCreate && !blocked) {
      expect(plan.reason).toBeUndefined();
      expect(plan.workers).toBe(requested);
      expect(name).toBe(workerDatabaseName(plan.baseName, Number(process.env.VITEST_POOL_ID)));
    } else {
      expect(plan.workers).toBe(1);
      const serialName = expectedSerialDatabaseName(plan);
      if (serialName !== undefined) expect(name).toBe(serialName);
    }
  });
});
