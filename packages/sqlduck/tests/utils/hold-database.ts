/**
 * Run by `cross-query-directory.test.ts` in another process: hold a database
 * until it's killed.
 *
 * - `hold-database.ts directory <path>`: a scratch database of this directory.
 * - `hold-database.ts file <path>`: this file.
 */
import { DuckDBInstance } from "@duckdb/node-api";

import { ScratchDatabases } from "../../src/cross-query/scratch-databases.ts";
import { sqlduckDefaultLogtapeLogger } from "../../src/logger/sqlduck-default-logtape-logger.ts";

const [kind, target = ""] = process.argv.slice(2);

const instance = await DuckDBInstance.create();
const conn = await instance.connect();

if (kind === "directory") {
  const scratch = new ScratchDatabases({
    directory: target,
    logger: sqlduckDefaultLogtapeLogger,
  });
  const name = scratch.createName();
  await scratch.attach(name, instance);
  await conn.run(
    `CREATE TABLE "${name}".t AS SELECT range AS id FROM range(1000000)`
  );
  await conn.run(`CHECKPOINT "${name}"`);
} else {
  await conn.run(`ATTACH '${target}' AS scratch`);
}

console.log("ready");

// Keeps the connection referenced: once garbage collected, the database is closed
// and its file is unlocked
setInterval(() => {
  void conn.run("SELECT 1");
}, 1000);
