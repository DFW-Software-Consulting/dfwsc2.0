/**
 * Pure decisions behind running test files in parallel: how many workers, what
 * each worker's database is called, and when to give up and run serially.
 */
import { createHash } from "node:crypto";

/** Past this many workers a single Postgres is the limit (see docs/context/testing-backend.md). */
export const MAX_TEST_WORKERS = 8;
/** Upper bound for TEST_WORKERS: more would run into Postgres's default 100 connections. */
export const MAX_REQUESTED_WORKERS = 16;
/** Memory budget per worker process, with headroom over the measured peak. */
export const WORKER_MEMORY_BYTES = 320 * 1024 ** 2;

/**
 * Worker-sized shares of memory kept free: one for the main Vitest process and
 * one for whatever else runs under the same limit (the dev server, in the dev
 * container).
 */
const RESERVED_MEMORY_SHARES = 2;

export type UrlProblem =
  | "unsupported-database-url"
  | "unsupported-database-name"
  | "worker-like-database-name";

export type SerialReason =
  | UrlProblem
  | "cannot-create-databases"
  | "another-run"
  | "database-unreachable"
  | "foreign-database";

export function decideWorkerCount(input: {
  requested?: string;
  cpus: number;
  memoryBytes: number;
}): number {
  const requested = input.requested?.trim();
  if (requested) {
    if (!/^[1-9]\d*$/.test(requested) || Number(requested) > MAX_REQUESTED_WORKERS) {
      throw new Error(
        `TEST_WORKERS must be a whole number from 1 to ${MAX_REQUESTED_WORKERS}, got "${requested}".`
      );
    }
    return Number(requested);
  }
  const byMemory = Math.floor(input.memoryBytes / WORKER_MEMORY_BYTES) - RESERVED_MEMORY_SHARES;
  return Math.max(1, Math.min(input.cpus, byMemory, MAX_TEST_WORKERS));
}

const MARKER = "_vitest_w";
const MAX_IDENTIFIER_LENGTH = 63;
const MAX_POOL_ID = 999;
const MAX_STEM_LENGTH = MAX_IDENTIFIER_LENGTH - MARKER.length - String(MAX_POOL_ID).length;
const WORKER_NAME = new RegExp(`${MARKER}\\d+$`);
// pg decodes the URL path with decodeURI, so only names that need no escaping are safe.
const PLAIN_NAME = /^[A-Za-z0-9_-]+$/;

function stem(base: string): string {
  if (base.length <= MAX_STEM_LENGTH) return base;
  const hash = createHash("sha256").update(base).digest("hex").slice(0, 8);
  return `${base.slice(0, MAX_STEM_LENGTH - hash.length - 1)}_${hash}`;
}

/** `base` must be a plain (ASCII) name, as inspectDatabaseUrl() guarantees. */
export function workerDatabaseName(base: string, poolId: number): string {
  if (!Number.isInteger(poolId) || poolId < 1 || poolId > MAX_POOL_ID) {
    throw new Error(`Cannot name a worker database for pool id ${poolId}.`);
  }
  return `${stem(base)}${MARKER}${poolId}`;
}

export function isWorkerDatabaseName(name: string, base: string): boolean {
  const prefix = `${stem(base)}${MARKER}`;
  return name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length));
}

/** Database comment that says this harness created it for `base`. */
export function workerDatabaseMarker(base: string): string {
  return `vitest worker database for ${base}`;
}

/**
 * What cleanup may do with a database: "drop" only one that is both named and
 * marked as ours; "foreign" is a worker name somebody else made, which is kept.
 */
export function databaseDisposition(
  name: string,
  comment: string | null,
  base: string
): "drop" | "foreign" | "ignore" {
  if (!isWorkerDatabaseName(name, base)) return "ignore";
  return comment === workerDatabaseMarker(base) ? "drop" : "foreign";
}

export function inspectDatabaseUrl(databaseUrl: string): { name: string; problem?: UrlProblem } {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return { name: "", problem: "unsupported-database-url" };
  }
  const name = url.pathname.slice(1);
  if (!/^postgres(ql)?:$/.test(url.protocol) || !name) {
    return { name: "", problem: "unsupported-database-url" };
  }
  if (!PLAIN_NAME.test(name)) return { name, problem: "unsupported-database-name" };
  if (WORKER_NAME.test(name)) return { name, problem: "worker-like-database-name" };
  return { name };
}

export function workerDatabaseUrl(databaseUrl: string, poolId: number): string {
  const url = new URL(databaseUrl);
  const name = url.pathname.slice(1);
  if (!name) throw new Error("DATABASE_URL names no database.");
  url.pathname = `/${workerDatabaseName(name, poolId)}`;
  return url.toString();
}

export function decideFallback(input: {
  workers: number;
  canCreateDatabases: boolean;
  lockAcquired: boolean;
  unreachable?: boolean;
  urlProblem?: UrlProblem;
  foreignDatabase?: boolean;
}): { workers: number; reason?: SerialReason } {
  if (input.workers <= 1) return { workers: 1 };
  if (input.urlProblem) return { workers: 1, reason: input.urlProblem };
  if (input.unreachable) return { workers: 1, reason: "database-unreachable" };
  if (!input.canCreateDatabases) return { workers: 1, reason: "cannot-create-databases" };
  if (!input.lockAcquired) return { workers: 1, reason: "another-run" };
  if (input.foreignDatabase) return { workers: 1, reason: "foreign-database" };
  return { workers: input.workers };
}

/** The database a serial run must be on, or undefined when the URL gives no name to compare. */
export function expectedSerialDatabaseName(plan: {
  baseUrl: string;
  baseName: string;
}): string | undefined {
  const { problem } = inspectDatabaseUrl(plan.baseUrl);
  // Here the name is empty or still encoded, so it cannot match current_database().
  if (problem === "unsupported-database-url" || problem === "unsupported-database-name") {
    return undefined;
  }
  return plan.baseName;
}
