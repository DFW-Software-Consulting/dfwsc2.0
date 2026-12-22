import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildServer } from "../../app";
import { db, pool } from "../../db/client";

describe("Health API Integration", () => {
  let app: any;

  beforeAll(async () => {
    app = await buildServer();
  });

  afterAll(async () => {
    await app.close();
  });

  describe("GET /api/v1/health", () => {
    it("should return 200 and ok status when DB is connected", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/health",
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.status).toBe("ok");
      expect(body.database).toBe("connected");
      expect(body).toHaveProperty("timestamp");
    });

    it("should return 503 and error status when DB execution fails", async () => {
      // Mock db.execute to throw an error
      const originalExecute = db.execute;
      try {
        db.execute = vi.fn().mockRejectedValueOnce(new Error("DB Down"));

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/health",
        });

        expect(response.statusCode).toBe(503);
        const body = response.json();
        expect(body.status).toBe("error");
        expect(body.database).toBe("disconnected");
      } finally {
        // Restore original execute
        db.execute = originalExecute;
      }
    });
  });

  describe("GET /api/v1/health request logging", () => {
    let logged: string[] = [];
    let loggingApp: Awaited<ReturnType<typeof buildServer>>;

    beforeAll(async () => {
      loggingApp = await buildServer({ logStream: { write: (line) => logged.push(line) } });
      await loggingApp.ready();
    });

    afterAll(async () => {
      await loggingApp.close();
    });

    it("writes no log lines for a healthy probe", async () => {
      logged = [];

      const response = await loggingApp.inject({ method: "GET", url: "/api/v1/health" });

      expect(response.statusCode).toBe(200);
      expect(logged.map((line) => JSON.parse(line).msg)).toEqual([]);
    });

    it("still logs the error when the database check fails", async () => {
      logged = [];
      const execute = vi.spyOn(db, "execute").mockRejectedValueOnce(new Error("DB Down"));
      try {
        const response = await loggingApp.inject({ method: "GET", url: "/api/v1/health" });

        expect(response.statusCode).toBe(503);
        expect(logged.map((line) => JSON.parse(line))).toContainEqual(
          expect.objectContaining({
            level: 50,
            msg: "Health check failed - database connection error",
          })
        );
      } finally {
        execute.mockRestore();
      }
    });

    it("writes one warning, with the request id and wait, for a probe that hangs", async () => {
      logged = [];
      let answer: () => void = () => {};
      let started: () => void = () => {};
      const queryStarted = new Promise<void>((resolve) => {
        started = resolve;
      });
      const execute = vi.spyOn(db, "execute").mockImplementationOnce((() => {
        started();
        return new Promise<void>((resolve) => {
          answer = resolve;
        });
      }) as never);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const pending = loggingApp
          .inject({ method: "GET", url: "/api/v1/health" })
          .then((response) => response);
        await queryStarted;

        await vi.advanceTimersByTimeAsync(3_999);
        expect(logged).toEqual([]);
        await vi.advanceTimersByTimeAsync(60_000);
        answer();
        const response = await pending;

        expect(response.statusCode).toBe(200);
        expect(logged.map((line) => JSON.parse(line))).toEqual([
          expect.objectContaining({
            level: 40,
            reqId: expect.any(String),
            waitedMs: 4_000,
            msg: "Health check is slow - database has not answered",
          }),
        ]);
      } finally {
        vi.useRealTimers();
        execute.mockRestore();
      }
    });

    it.each([
      ["a fast probe", 200, () => Promise.resolve()],
      ["a failing probe", 503, () => Promise.reject(new Error("DB Down"))],
    ])("leaves no slow-probe timer or warning after %s", async (_name, status, query) => {
      logged = [];
      const execute = vi.spyOn(db, "execute").mockImplementationOnce(query as never);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const response = await loggingApp.inject({ method: "GET", url: "/api/v1/health" });
        await vi.advanceTimersByTimeAsync(60_000);

        expect(response.statusCode).toBe(status);
        expect(vi.getTimerCount()).toBe(0);
        expect(logged.map((line) => JSON.parse(line).level)).toEqual(status === 503 ? [50] : []);
      } finally {
        vi.useRealTimers();
        execute.mockRestore();
      }
    });
  });

  describe("database pool", () => {
    it("keeps idle connections for 150 s with TCP keepalive", () => {
      expect(pool.options).toMatchObject({
        idleTimeoutMillis: 150_000,
        connectionTimeoutMillis: 5_000,
        keepAlive: true,
        keepAliveInitialDelayMillis: 30_000,
      });
    });
  });
});
