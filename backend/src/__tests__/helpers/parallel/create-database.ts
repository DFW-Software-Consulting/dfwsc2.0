/**
 * Creating a worker database and marking it, kept apart so that the failure
 * between the two statements can be tested with a fake query.
 */
import { escapeIdentifier, escapeLiteral } from "pg";

/**
 * Creates `name` and writes `marker` as its comment. Cleanup drops marked
 * databases only, so a database that cannot be marked is dropped here, through
 * the same `query` (the advisory lock lives on that connection).
 */
export async function createMarkedDatabase(
  query: (sql: string) => Promise<unknown>,
  { name, marker, template }: { name: string; marker: string; template?: string }
): Promise<void> {
  const database = escapeIdentifier(name);
  // Outside the try: a failed create made nothing that is ours to drop.
  await query(
    `CREATE DATABASE ${database}${template ? ` TEMPLATE ${escapeIdentifier(template)}` : ""}`
  );
  try {
    await query(`COMMENT ON DATABASE ${database} IS ${escapeLiteral(marker)}`);
  } catch (error) {
    await query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`).catch(() => {
      // The name only: a connection error's message can carry the host or credentials.
      process.stderr.write(`Could not remove the unmarked database ${name}; drop it by hand.\n`);
    });
    throw error;
  }
}
