import type { MigrationResultSet } from "kysely/migration";

import { createDb } from "../src/db.ts";
import { createMigrator } from "../src/migrator.ts";

const commands = ["latest", "up", "down", "reset", "status"] as const;
type Command = (typeof commands)[number];

const isCommand = (value: string): value is Command =>
  (commands as readonly string[]).includes(value);

const [command = "status"] = process.argv.slice(2);
if (!isCommand(command)) {
  console.error(
    `Unknown command '${command}', expected one of: ${commands.join(", ")}`
  );
  process.exit(1);
}

const db = createDb();
const migrator = createMigrator(db);

/**
 * Run migrations, print what was done and throw when one failed.
 */
const apply = async (run: () => Promise<MigrationResultSet>): Promise<void> => {
  const { error, results = [] } = await run();
  if (results.length === 0) {
    console.log("Nothing to do");
  }
  for (const { migrationName, direction, status } of results) {
    console.log(`${status.padEnd(9)} ${direction.padEnd(4)} ${migrationName}`);
  }
  if (error !== undefined) {
    throw error instanceof Error
      ? error
      : new Error("Migration failed", { cause: error });
  }
};

const status = async (): Promise<void> => {
  const all = await migrator.getMigrations();
  for (const { name, executedAt } of all) {
    console.log(
      `${executedAt === undefined ? "pending " : "executed"} ${name}`
    );
  }
};

/**
 * Down to the first migration, then up again: loses the data.
 */
const reset = async (): Promise<void> => {
  const all = await migrator.getMigrations();
  for (const { executedAt } of all) {
    if (executedAt !== undefined) {
      await apply(async () => await migrator.migrateDown());
    }
  }
  await apply(async () => await migrator.migrateToLatest());
};

try {
  switch (command) {
    case "latest": {
      await apply(async () => await migrator.migrateToLatest());
      break;
    }
    case "up": {
      await apply(async () => await migrator.migrateUp());
      break;
    }
    case "down": {
      await apply(async () => await migrator.migrateDown());
      break;
    }
    case "reset": {
      await reset();
      break;
    }
    case "status": {
      await status();
      break;
    }
    default: {
      // exhaustive: a new command must be handled above
      const unhandled: never = command;
      throw new Error(`Unhandled command ${String(unhandled)}`);
    }
  }
} catch (error) {
  console.error("Migration failed:", error);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
