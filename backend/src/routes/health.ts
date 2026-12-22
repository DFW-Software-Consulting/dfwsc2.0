import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/client";
import { errorLogFields } from "../lib/safe-error-log";

// Below the container healthcheck's 5 s timeout, so a hung probe is logged before it is given up on.
const HEALTH_SLOW_PROBE_MS = 4_000;

export default async function healthRoutes(fastify: FastifyInstance) {
  // The container healthcheck calls this every few seconds: no request lines below warn.
  fastify.get("/health", { logLevel: "warn" }, async (request, reply) => {
    const slowProbe = setTimeout(() => {
      request.log.warn(
        { waitedMs: HEALTH_SLOW_PROBE_MS },
        "Health check is slow - database has not answered"
      );
    }, HEALTH_SLOW_PROBE_MS);
    try {
      await db.execute(sql`SELECT 1`);
      reply.code(200).send({
        status: "ok",
        database: "connected",
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      request.log.error(errorLogFields(error), "Health check failed - database connection error");
      reply.code(503).send({
        status: "error",
        database: "disconnected",
        timestamp: new Date().toISOString(),
      });
    } finally {
      clearTimeout(slowProbe);
    }
  });
}
