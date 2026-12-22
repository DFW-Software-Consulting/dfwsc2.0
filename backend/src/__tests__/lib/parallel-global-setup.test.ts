import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
  databases: new Map<string, string | null>(),
  statements: [] as string[],
  // The id of the client that issued each entry of `statements`.
  issuers: [] as number[],
  clients: 0,
  dropError: undefined as Error | undefined,
  createError: undefined as { name: string; error: Error } | undefined,
  commentError: undefined as { name: string; error: Error } | undefined,
  connectError: undefined as Error | undefined,
  roleCanCreate: true,
  lockFree: true,
}));

vi.mock("pg", () => ({
  escapeIdentifier: (value: string) => `"${value}"`,
  escapeLiteral: (value: string) => `'${value}'`,
  Client: class {
    readonly id: number;
    constructor() {
      this.id = ++server.clients;
    }
    on() {}
    async connect() {
      if (server.connectError) throw server.connectError;
    }
    async end() {}
    async query(text: string) {
      server.statements.push(text);
      server.issuers.push(this.id);
      if (text.includes("pg_roles")) return { rows: [{ ok: server.roleCanCreate }] };
      if (text.includes("pg_try_advisory_lock")) return { rows: [{ ok: server.lockFree }] };
      if (text.includes("FROM pg_database")) {
        return { rows: [...server.databases].map(([datname, marker]) => ({ datname, marker })) };
      }
      const [, verb, name] =
        /^(CREATE|DROP|COMMENT ON) DATABASE (?:IF EXISTS )?"([^"]+)"/.exec(text) ?? [];
      if (verb === "CREATE") {
        if (server.createError?.name === name) throw server.createError.error;
        server.databases.set(name, null);
      }
      if (verb === "COMMENT ON") {
        if (server.commentError?.name === name) throw server.commentError.error;
        server.databases.set(name, /IS '(.*)'$/.exec(text)?.[1] ?? null);
      }
      if (verb === "DROP") {
        if (server.dropError) throw server.dropError;
        server.databases.delete(name);
      }
      return { rows: [] };
    }
  },
}));
vi.mock("drizzle-orm/node-postgres", () => ({ drizzle: () => ({}) }));
vi.mock("drizzle-orm/node-postgres/migrator", () => ({ migrate: vi.fn() }));

import { migrate } from "drizzle-orm/node-postgres/migrator";
import setup from "../helpers/parallel/global-setup";
import { workerDatabaseMarker } from "../helpers/parallel/plan";

const OURS = workerDatabaseMarker("portal");
const THEIRS = workerDatabaseMarker("other");

function project(maxWorkers: number) {
  return { config: { maxWorkers }, provide: vi.fn() };
}

async function run(target: ReturnType<typeof project>) {
  return setup(target as unknown as Parameters<typeof setup>[0]);
}

/** Every statement that changes the server, in the order it was issued. */
function changes() {
  return server.statements.filter((text) => /^(CREATE|DROP|COMMENT ON) DATABASE/.test(text));
}

function drops() {
  return server.statements.filter((text) => text.startsWith("DROP DATABASE"));
}

/** The id of the client that issued the first statement containing `fragment`. */
function issuerOf(fragment: string) {
  return server.issuers[server.statements.findIndex((text) => text.includes(fragment))];
}

function dropOf(name: string) {
  return `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`;
}

function expectSerial(target: ReturnType<typeof project>, reason: string) {
  expect(target.config.maxWorkers).toBe(1);
  expect(target.provide).toHaveBeenCalledWith(
    "testDatabases",
    expect.objectContaining({ workers: 1, reason })
  );
}

describe("parallel global setup", () => {
  let output: string[];

  beforeEach(() => {
    server.databases.clear();
    server.statements.length = 0;
    server.issuers.length = 0;
    server.clients = 0;
    server.dropError = undefined;
    server.createError = undefined;
    server.commentError = undefined;
    server.connectError = undefined;
    server.roleCanCreate = true;
    server.lockFree = true;
    vi.mocked(migrate).mockReset();
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5432/portal");
    vi.stubEnv("TEST_WORKERS", "");
    vi.stubEnv("VITEST_MAX_WORKERS", "");
    output = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      output.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("marks what it creates and drops it at teardown", async () => {
    const teardown = await run(project(2));
    expect([...server.databases.keys()]).toEqual(["portal_vitest_w1", "portal_vitest_w2"]);
    expect([...server.databases.values()].every((marker) => marker?.includes("portal"))).toBe(true);
    await teardown?.();
    expect(server.databases.size).toBe(0);
  });

  it("never drops an unmarked database, and goes serial naming it", async () => {
    server.databases.set("portal_vitest_w9", null);
    const target = project(2);
    await run(target);
    expect([...server.databases.keys()]).toEqual(["portal_vitest_w9"]);
    expect(server.statements.some((text) => text.startsWith("DROP"))).toBe(false);
    expect(target.config.maxWorkers).toBe(1);
    expect(output.join("")).toContain("portal_vitest_w9");
  });

  it.each(["postgresql://u:p@localhost/my+db", "/var/run/postgresql portal"])(
    "goes serial without connecting for %j",
    async (url) => {
      vi.stubEnv("DATABASE_URL", url);
      const target = project(4);
      await run(target);
      expect(target.config.maxWorkers).toBe(1);
      expect(server.clients).toBe(0);
      expect(output).toHaveLength(1);
    }
  );

  it("reports the setup failure even when the cleanup fails too", async () => {
    vi.mocked(migrate).mockImplementation(async () => {
      server.dropError = new Error("cleanup failed");
      throw new Error("migration failed");
    });
    await expect(run(project(2))).rejects.toThrow("migration failed");
  });

  it("changes nothing and goes serial when the role lacks CREATEDB", async () => {
    server.roleCanCreate = false;
    server.databases.set("portal_vitest_w1", OURS);
    const target = project(2);
    const teardown = await run(target);
    expectSerial(target, "cannot-create-databases");
    expect(output.join("")).toContain("the database role cannot create databases");
    expect(changes()).toEqual([]);
    expect(teardown).toBeUndefined();
  });

  it("changes nothing and goes serial when another run holds the lock", async () => {
    server.lockFree = false;
    // The other run's database: marked for this base, so only the lock protects it.
    server.databases.set("portal_vitest_w1", OURS);
    const target = project(2);
    const teardown = await run(target);
    expectSerial(target, "another-run");
    expect(output.join("")).toContain("another test run is using the worker databases");
    expect(changes()).toEqual([]);
    expect(teardown).toBeUndefined();
  });

  it("drops a marked leftover before creating the new databases", async () => {
    // An id this run does not create, so only the leftover cleanup touches it.
    server.databases.set("portal_vitest_w7", OURS);
    server.databases.set("other_vitest_w1", THEIRS);
    const target = project(2);
    await run(target);
    expect(target.config.maxWorkers).toBe(2);
    expect(drops()).toEqual([dropOf("portal_vitest_w7")]);
    expect(changes()[0]).toBe(dropOf("portal_vitest_w7"));
    expect([...server.databases.keys()]).toEqual([
      "other_vitest_w1",
      "portal_vitest_w1",
      "portal_vitest_w2",
    ]);
  });

  it.each([
    ["unmarked", null],
    ["marked for another base", THEIRS],
  ])("keeps a worker-named database that is %s, even beside a leftover", async (_, comment) => {
    server.databases.set("portal_vitest_w7", OURS);
    server.databases.set("portal_vitest_w9", comment);
    const target = project(2);
    await run(target);
    expectSerial(target, "foreign-database");
    expect(output.join("")).toContain("portal_vitest_w9");
    expect(changes()).toEqual([]);
  });

  it("drops at teardown exactly what this run created and marked", async () => {
    server.databases.set("postgres", null);
    server.databases.set("portal", null);
    server.databases.set("portal_backup", OURS);
    server.databases.set("other_vitest_w1", THEIRS);
    const teardown = await run(project(2));
    // Worker names that turn up during the run without this run's mark.
    server.databases.set("portal_vitest_w8", THEIRS);
    server.databases.set("portal_vitest_w9", null);
    server.statements.length = 0;
    server.issuers.length = 0;
    await teardown?.();
    expect(drops()).toEqual([dropOf("portal_vitest_w1"), dropOf("portal_vitest_w2")]);
    expect([...server.databases.keys()]).toEqual([
      "postgres",
      "portal",
      "portal_backup",
      "other_vitest_w1",
      "portal_vitest_w8",
      "portal_vitest_w9",
    ]);
  });

  it("removes what it created when the second database cannot be made", async () => {
    server.databases.set("portal", null);
    server.createError = { name: "portal_vitest_w2", error: new Error("disk full") };
    const target = project(2);
    await expect(run(target)).rejects.toBe(server.createError.error);
    expect(drops()).toEqual([dropOf("portal_vitest_w1")]);
    expect([...server.databases.keys()]).toEqual(["portal"]);
    expect(target.provide).not.toHaveBeenCalled();
  });

  it("removes a database it could not mark, along with the marked ones", async () => {
    server.databases.set("portal", null);
    server.commentError = { name: "portal_vitest_w2", error: new Error("comment failed") };
    const target = project(2);
    await expect(run(target)).rejects.toBe(server.commentError.error);
    expect(drops()).toEqual([dropOf("portal_vitest_w2"), dropOf("portal_vitest_w1")]);
    // Through the connection that holds the lock, the one that created it.
    const lockHolder = issuerOf("pg_try_advisory_lock");
    expect(issuerOf('CREATE DATABASE "portal_vitest_w2"')).toBe(lockHolder);
    expect(issuerOf(dropOf("portal_vitest_w2"))).toBe(lockHolder);
    expect([...server.databases.keys()]).toEqual(["portal"]);
    expect(target.provide).not.toHaveBeenCalled();
  });

  it.each([
    [Object.assign(new Error("secret-in-message"), { code: "ECONNREFUSED" }), "ECONNREFUSED"],
    [new TypeError("secret-in-message"), "TypeError"],
  ])("names the code or class of a setup error, never its message", async (error, label) => {
    server.connectError = error;
    const target = project(2);
    await run(target);
    expectSerial(target, "database-unreachable");
    expect(output.join("")).toContain(`(${label})`);
    expect(output.join("")).not.toContain("secret-in-message");
    expect(output.join("")).not.toContain("postgresql://");
  });

  it("says when it is serial without having been asked to be", async () => {
    await run(project(1));
    expect(output).toHaveLength(1);
    expect(output[0]).toContain("serially");
    expect(server.clients).toBe(0);
  });

  it("says nothing when TEST_WORKERS asked for serial", async () => {
    vi.stubEnv("TEST_WORKERS", "1");
    await run(project(1));
    expect(output).toEqual([]);
  });
});
