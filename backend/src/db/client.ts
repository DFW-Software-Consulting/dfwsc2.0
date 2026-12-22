import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { DEFAULT_DB_POOL_MAX } from "../lib/constants";

// Longer than the default intervals of the 30 s to 2 min jobs, so they can reuse a connection;
// jobs on 5 min or longer intervals may still open one. A script that uses the pool must end it to exit promptly.
const IDLE_CONNECTION_TIMEOUT_MS = 150_000;
// TCP keepalive, so a peer or middlebox that drops an idle connection is noticed.
const KEEPALIVE_INITIAL_DELAY_MS = 30_000;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: parseInt(process.env.DB_POOL_MAX ?? String(DEFAULT_DB_POOL_MAX), 10),
  idleTimeoutMillis: IDLE_CONNECTION_TIMEOUT_MS,
  connectionTimeoutMillis: 5_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: KEEPALIVE_INITIAL_DELAY_MS,
});

pool.on("error", (err) => {
  // Log and let the pool discard the dead client and reconnect on next checkout;
  // do NOT exit the process — idle-client errors (failover, brief network blips)
  // are recoverable and must not take the whole API down.
  console.error("Unexpected error on idle database client", err);
});

export const db = drizzle(pool);
export { pool };

/** A Drizzle handle: either the top-level `db` or an in-flight `tx` from `db.transaction(...)`. */
export type DbOrTx =
  | typeof db
  | (Parameters<typeof db.transaction>[0] extends (tx: infer T) => unknown ? T : never);
