import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMarkedDatabase } from "../helpers/parallel/create-database";

const NAME = "portal_vitest_w2";
const CREATE = `CREATE DATABASE "${NAME}"`;
const COMMENT = `COMMENT ON DATABASE "${NAME}" IS 'our mark'`;
const DROP = `DROP DATABASE IF EXISTS "${NAME}" WITH (FORCE)`;

/** A query that records every statement and fails those starting with a given verb. */
function fakeQuery(failures: Partial<Record<"CREATE" | "COMMENT" | "DROP", Error>> = {}) {
  const statements: string[] = [];
  const query = async (text: string) => {
    statements.push(text);
    const failure = failures[text.split(" ")[0] as keyof typeof failures];
    if (failure) throw failure;
  };
  return { query, statements };
}

describe("createMarkedDatabase", () => {
  let output: string[];

  beforeEach(() => {
    output = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      output.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates and then marks the database", async () => {
    const { query, statements } = fakeQuery();
    await createMarkedDatabase(query, { name: NAME, marker: "our mark" });
    expect(statements).toEqual([CREATE, COMMENT]);
    expect(output).toEqual([]);
  });

  it("drops the database it just created when marking it fails", async () => {
    const error = new Error("comment failed");
    const { query, statements } = fakeQuery({ COMMENT: error });
    await expect(createMarkedDatabase(query, { name: NAME, marker: "our mark" })).rejects.toBe(
      error
    );
    expect(statements).toEqual([CREATE, COMMENT, DROP]);
    expect(output).toEqual([]);
  });

  it("drops the new database, never the template", async () => {
    const error = new Error("comment failed");
    const { query, statements } = fakeQuery({ COMMENT: error });
    await expect(
      createMarkedDatabase(query, {
        name: NAME,
        marker: "our mark",
        template: "portal_vitest_w1",
      })
    ).rejects.toBe(error);
    expect(statements).toEqual([`${CREATE} TEMPLATE "portal_vitest_w1"`, COMMENT, DROP]);
  });

  it("keeps the marking error and names the database when the drop fails too", async () => {
    const error = new Error("comment failed");
    const { query, statements } = fakeQuery({
      COMMENT: error,
      DROP: new Error("drop failed at db.internal"),
    });
    await expect(createMarkedDatabase(query, { name: NAME, marker: "our mark" })).rejects.toBe(
      error
    );
    expect(statements).toEqual([CREATE, COMMENT, DROP]);
    expect(output).toEqual([`Could not remove the unmarked database ${NAME}; drop it by hand.\n`]);
  });

  it("neither marks nor drops anything when the create fails", async () => {
    const error = new Error("already exists");
    const { query, statements } = fakeQuery({ CREATE: error });
    await expect(createMarkedDatabase(query, { name: NAME, marker: "our mark" })).rejects.toBe(
      error
    );
    expect(statements).toEqual([CREATE]);
    expect(output).toEqual([]);
  });
});
