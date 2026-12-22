import { describe, expect, it } from "vitest";
import { expectedSerialDatabaseName, inspectDatabaseUrl } from "../helpers/parallel/plan";

function planFor(baseUrl: string) {
  return { baseUrl, baseName: inspectDatabaseUrl(baseUrl).name };
}

describe("expectedSerialDatabaseName", () => {
  it("names the database of a supported URL", () => {
    expect(expectedSerialDatabaseName(planFor("postgresql://localhost:5432/app_test"))).toBe(
      "app_test"
    );
  });

  it("still names a database that only looks like a worker database", () => {
    expect(expectedSerialDatabaseName(planFor("postgresql://localhost:5432/app_vitest_w1"))).toBe(
      "app_vitest_w1"
    );
  });

  it("expects no name for a socket-form URL", () => {
    expect(
      expectedSerialDatabaseName(planFor("socket:/var/run/postgresql?db=app_test"))
    ).toBeUndefined();
  });

  it("expects no name for a percent-encoded database name", () => {
    expect(
      expectedSerialDatabaseName(planFor("postgresql://localhost:5432/app%20test"))
    ).toBeUndefined();
  });
});
