/**
 * Runs once in the main Vitest process. When the run is parallel it gives every
 * pool id its own migrated database, cloned from nothing but the migrations, and
 * drops them afterwards. See setup-worker-database.ts for the worker side.
 */
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, escapeIdentifier, escapeLiteral } from "pg";
import type { TestProject } from "vitest/node";
import {
  databaseDisposition,
  decideFallback,
  inspectDatabaseUrl,
  MAX_REQUESTED_WORKERS,
  type SerialReason,
  workerDatabaseMarker,
  workerDatabaseName,
  workerDatabaseUrl,
} from "./plan";

export interface TestDatabases {
  /** Workers this run really uses; 1 means serial on the database in DATABASE_URL. */
  workers: number;
  /** Why a run that asked for more is serial. */
  reason?: SerialReason;
  /** Set when --maxWorkers, --no-file-parallelism or VITEST_MAX_WORKERS chose the count. */
  cliWorkers?: number;
  baseUrl: string;
  baseName: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    testDatabases: TestDatabases;
  }
}

const migrationsFolder = path.join(__dirname, "..", "..", "..", "..", "drizzle");
// Advisory lock class for "these worker databases are in use"; any fixed int4 will do.
const LOCK_CLASS = 726_354_001;

const SERIAL_MESSAGES: Record<SerialReason, string> = {
  "cannot-create-databases": "the database role cannot create databases",
  "another-run": "another test run is using the worker databases",
  "database-unreachable": "Postgres could not be reached",
  "unsupported-database-url": "DATABASE_URL is not a postgresql:// URL that names a database",
  "unsupported-database-name":
    "the database name has characters other than letters, digits, _ and -",
  "worker-like-database-name": "the database name looks like a worker database (_vitest_w<n>)",
  "foreign-database": "a database with a worker name was not created by this harness",
};

function chosenOnCommandLine(): boolean {
  return (
    Boolean(process.env.VITEST_MAX_WORKERS) ||
    process.argv.some((arg) =>
      /^--(max-?workers|no-file-?parallelism|file-?parallelism)/i.test(arg)
    )
  );
}

export default async function setup(project: TestProject) {
  const baseUrl = process.env.DATABASE_URL ?? "";
  const wanted = project.config.maxWorkers;
  const { name: baseName, problem: urlProblem } = inspectDatabaseUrl(baseUrl);
  const cli = chosenOnCommandLine();
  const provide = (workers: number, reason?: SerialReason, detail = "") => {
    // Read by the pool after global setup, so this is what serialises a fallback run.
    project.config.maxWorkers = workers;
    project.provide("testDatabases", {
      workers,
      reason,
      cliWorkers: cli ? wanted : undefined,
      baseUrl,
      baseName,
    });
    if (reason) {
      process.stderr.write(`Running test files serially: ${SERIAL_MESSAGES[reason]}${detail}.\n`);
    }
  };

  // Serial: no connection, no extra databases.
  if (wanted <= 1) {
    if (!cli && !process.env.TEST_WORKERS?.trim()) {
      process.stderr.write(
        `Running test files serially: this process has the CPU or memory for one worker only (TEST_WORKERS, up to ${MAX_REQUESTED_WORKERS}, overrides).\n`
      );
    }
    return provide(1);
  }
  if (urlProblem) return provide(1, urlProblem);

  const admin = new Client({ connectionString: baseUrl, connectionTimeoutMillis: 5_000 });
  // A dropped idle connection only loses the lock; it must not crash the run.
  admin.on("error", () => {});

  const listWorkerDatabases = async () => {
    const { rows } = await admin.query<{ datname: string; marker: string | null }>(
      "SELECT datname, shobj_description(oid, 'pg_database') AS marker FROM pg_database"
    );
    const found = { drop: [] as string[], foreign: [] as string[], ignore: [] as string[] };
    for (const { datname, marker } of rows) {
      found[databaseDisposition(datname, marker, baseName)].push(datname);
    }
    return found;
  };

  let canCreateDatabases = false;
  let lockAcquired = false;
  let unreachable = false;
  // Code or class only: a connection error's message can carry the host or credentials.
  let errorKind = "";
  let foreign: string[] = [];
  try {
    await admin.connect();
    const role = await admin.query(
      "SELECT rolcreatedb OR rolsuper AS ok FROM pg_roles WHERE rolname = current_user"
    );
    canCreateDatabases = role.rows[0]?.ok === true;
    if (canCreateDatabases) {
      const lock = await admin.query("SELECT pg_try_advisory_lock($1, hashtext($2)) AS ok", [
        LOCK_CLASS,
        baseName,
      ]);
      lockAcquired = lock.rows[0].ok === true;
      if (lockAcquired) foreign = (await listWorkerDatabases()).foreign;
    }
  } catch (error) {
    unreachable = true;
    const { code } = (error ?? {}) as { code?: unknown };
    errorKind =
      typeof code === "string" ? code : error instanceof Error ? error.constructor.name : "unknown";
  }

  const plan = decideFallback({
    workers: wanted,
    canCreateDatabases,
    lockAcquired,
    unreachable,
    foreignDatabase: foreign.length > 0,
  });
  if (plan.reason) {
    await admin.end().catch(() => {});
    const detail =
      plan.reason === "foreign-database"
        ? ` (${foreign.join(", ")}; drop it by hand if it is a leftover)`
        : plan.reason === "database-unreachable"
          ? ` (${errorKind})`
          : "";
    return provide(plan.workers, plan.reason, detail);
  }

  const dropWorkerDatabases = async () => {
    for (const name of (await listWorkerDatabases()).drop) {
      await admin.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(name)} WITH (FORCE)`);
    }
  };
  const teardown = async () => {
    try {
      await dropWorkerDatabases();
    } finally {
      await admin.end();
    }
  };
  const create = async (id: number, template?: string) => {
    const name = escapeIdentifier(workerDatabaseName(baseName, id));
    await admin.query(
      `CREATE DATABASE ${name}${template ? ` TEMPLATE ${escapeIdentifier(template)}` : ""}`
    );
    // The mark is what allows cleanup to drop it; a clone does not inherit it.
    await admin.query(
      `COMMENT ON DATABASE ${name} IS ${escapeLiteral(workerDatabaseMarker(baseName))}`
    );
  };

  try {
    // Leftovers of a run that was killed before its teardown.
    await dropWorkerDatabases();
    await create(1);
    const migrator = new Client({ connectionString: workerDatabaseUrl(baseUrl, 1) });
    await migrator.connect();
    try {
      await migrate(drizzle(migrator), { migrationsFolder });
    } finally {
      await migrator.end();
    }
    for (let id = 2; id <= wanted; id++) await create(id, workerDatabaseName(baseName, 1));
  } catch (error) {
    // A cleanup failure must not replace the reason the setup failed.
    await teardown().catch((cleanupError) => {
      process.stderr.write(`Could not remove the worker databases: ${cleanupError.message}\n`);
    });
    throw error;
  }

  provide(wanted);
  return teardown;
}
