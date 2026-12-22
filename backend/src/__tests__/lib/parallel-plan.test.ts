import { describe, expect, it } from "vitest";
import {
  databaseDisposition,
  decideFallback,
  decideWorkerCount,
  inspectDatabaseUrl,
  isWorkerDatabaseName,
  MAX_REQUESTED_WORKERS,
  MAX_TEST_WORKERS,
  WORKER_MEMORY_BYTES,
  workerDatabaseMarker,
  workerDatabaseName,
  workerDatabaseUrl,
} from "../helpers/parallel/plan";

const GB = 1024 ** 3;

describe("decideWorkerCount", () => {
  it("uses one worker per available CPU", () => {
    expect(decideWorkerCount({ cpus: 4, memoryBytes: 16 * GB })).toBe(4);
  });

  it("stays serial on one CPU", () => {
    expect(decideWorkerCount({ cpus: 1, memoryBytes: 16 * GB })).toBe(1);
  });

  it("caps the count on a large machine", () => {
    expect(decideWorkerCount({ cpus: 64, memoryBytes: 256 * GB })).toBe(MAX_TEST_WORKERS);
  });

  it("is limited by memory, keeping a share each for the main process and its neighbours", () => {
    expect(decideWorkerCount({ cpus: 16, memoryBytes: 4 * WORKER_MEMORY_BYTES })).toBe(2);
  });

  it("allows at most 4 workers on 2 GB", () => {
    expect(decideWorkerCount({ cpus: 2, memoryBytes: 2 * GB })).toBe(2);
    expect(decideWorkerCount({ cpus: 4, memoryBytes: 2 * GB })).toBe(4);
    expect(decideWorkerCount({ cpus: 8, memoryBytes: 2 * GB })).toBe(4);
  });

  it("never goes below one worker", () => {
    expect(decideWorkerCount({ cpus: 8, memoryBytes: WORKER_MEMORY_BYTES / 2 })).toBe(1);
  });

  it("lets TEST_WORKERS override both limits", () => {
    expect(decideWorkerCount({ requested: "1", cpus: 24, memoryBytes: 64 * GB })).toBe(1);
    expect(decideWorkerCount({ requested: "12", cpus: 2, memoryBytes: GB })).toBe(12);
  });

  it("treats an empty TEST_WORKERS as unset", () => {
    expect(decideWorkerCount({ requested: "  ", cpus: 4, memoryBytes: 16 * GB })).toBe(4);
  });

  it.each(["0", "-2", "1.5", "four", "4x"])("rejects TEST_WORKERS=%s", (requested) => {
    expect(() => decideWorkerCount({ requested, cpus: 4, memoryBytes: 16 * GB })).toThrow(
      "TEST_WORKERS"
    );
  });
});

describe("upper bounds", () => {
  it("accepts TEST_WORKERS up to the maximum and rejects more, naming it", () => {
    const at = { cpus: 4, memoryBytes: 16 * GB };
    expect(decideWorkerCount({ ...at, requested: String(MAX_REQUESTED_WORKERS) })).toBe(
      MAX_REQUESTED_WORKERS
    );
    expect(() =>
      decideWorkerCount({ ...at, requested: String(MAX_REQUESTED_WORKERS + 1) })
    ).toThrow(`${MAX_REQUESTED_WORKERS}`);
  });

  it.each([0, 1000, 1.5, Number.NaN])("refuses to name a database for pool id %s", (poolId) => {
    expect(() => workerDatabaseName("x".repeat(63), poolId)).toThrow("pool id");
  });

  it("fits the longest base and pool id in 63 bytes", () => {
    expect(Buffer.byteLength(workerDatabaseName("x".repeat(63), 999))).toBeLessThanOrEqual(63);
  });
});

describe("inspectDatabaseUrl", () => {
  it("accepts a plain database name", () => {
    expect(inspectDatabaseUrl("postgres://u:p@localhost/my_db-2")).toEqual({ name: "my_db-2" });
  });

  it.each([
    ["", "unsupported-database-url"],
    ["/var/run/postgresql portal", "unsupported-database-url"],
    ["socket:/var/run/postgresql?db=portal", "unsupported-database-url"],
    ["postgresql://u:p@localhost:5432", "unsupported-database-url"],
    ["postgresql://u:p@localhost/my+db", "unsupported-database-name"],
    ["postgresql://u:p@localhost/my%20db", "unsupported-database-name"],
    ["postgresql://u:p@localhost/portal_vitest_w1", "worker-like-database-name"],
  ])("goes serial for %j", (url, problem) => {
    expect(inspectDatabaseUrl(url)).toMatchObject({ problem });
  });
});

describe("databaseDisposition", () => {
  const marker = workerDatabaseMarker("portal");

  it("drops only a worker database carrying this base's marker", () => {
    expect(databaseDisposition("portal_vitest_w2", marker, "portal")).toBe("drop");
  });

  it.each([null, "my own notes", workerDatabaseMarker("other")])(
    "keeps a worker-named database whose comment is %j",
    (comment) => {
      expect(databaseDisposition("portal_vitest_w2", comment, "portal")).toBe("foreign");
    }
  );

  it("ignores every other database, marked or not", () => {
    expect(databaseDisposition("portal", marker, "portal")).toBe("ignore");
    expect(databaseDisposition("portal_backup", marker, "portal")).toBe("ignore");
  });
});

describe("worker database names and URLs", () => {
  const url = "postgresql://user:p%40ss@db:5433/portal?sslmode=disable";

  it("derives the database from the base name and the pool id", () => {
    expect(workerDatabaseName("portal", 3)).toBe("portal_vitest_w3");
  });

  it("changes only the database in the URL", () => {
    expect(workerDatabaseUrl(url, 2)).toBe(
      "postgresql://user:p%40ss@db:5433/portal_vitest_w2?sslmode=disable"
    );
  });

  it("refuses a URL that names no database", () => {
    expect(() => workerDatabaseUrl("postgresql://user:x@localhost:5432", 1)).toThrow("database");
  });

  it("keeps long names inside Postgres's 63 byte limit and distinct", () => {
    const a = `${"x".repeat(60)}a`;
    const b = `${"x".repeat(60)}b`;
    expect(workerDatabaseName(a, 12).length).toBeLessThanOrEqual(63);
    expect(workerDatabaseName(a, 1)).not.toBe(workerDatabaseName(b, 1));
    expect(isWorkerDatabaseName(workerDatabaseName(a, 12), a)).toBe(true);
    expect(isWorkerDatabaseName(workerDatabaseName(a, 12), b)).toBe(false);
  });

  it("recognises only its own leftovers", () => {
    expect(isWorkerDatabaseName("portal_vitest_w1", "portal")).toBe(true);
    expect(isWorkerDatabaseName("portal_vitest_w14", "portal")).toBe(true);
    expect(isWorkerDatabaseName("portal", "portal")).toBe(false);
    expect(isWorkerDatabaseName("portal_w1", "portal")).toBe(false);
    expect(isWorkerDatabaseName("portal_vitest_w1_backup", "portal")).toBe(false);
    expect(isWorkerDatabaseName("portal2_vitest_w1", "portal")).toBe(false);
  });
});

describe("decideFallback", () => {
  const ok = { workers: 4, canCreateDatabases: true, lockAcquired: true };

  it("stays parallel when nothing is in the way", () => {
    expect(decideFallback(ok)).toEqual({ workers: 4 });
  });

  it("goes serial when the role cannot create databases", () => {
    expect(decideFallback({ ...ok, canCreateDatabases: false })).toEqual({
      workers: 1,
      reason: "cannot-create-databases",
    });
  });

  it("goes serial when another run holds the worker databases", () => {
    expect(decideFallback({ ...ok, lockAcquired: false })).toEqual({
      workers: 1,
      reason: "another-run",
    });
  });

  it("goes serial when Postgres cannot be reached", () => {
    expect(decideFallback({ ...ok, unreachable: true })).toEqual({
      workers: 1,
      reason: "database-unreachable",
    });
  });

  it("goes serial for a URL it cannot work with", () => {
    expect(decideFallback({ ...ok, urlProblem: "unsupported-database-name" })).toEqual({
      workers: 1,
      reason: "unsupported-database-name",
    });
  });

  it("goes serial when a database it did not make is in the way", () => {
    expect(decideFallback({ ...ok, foreignDatabase: true })).toEqual({
      workers: 1,
      reason: "foreign-database",
    });
  });

  it("gives no reason when serial was asked for", () => {
    expect(decideFallback({ ...ok, workers: 1, canCreateDatabases: false })).toEqual({
      workers: 1,
    });
  });
});
