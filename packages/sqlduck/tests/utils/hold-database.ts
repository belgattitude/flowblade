/**
 * Run by `cross-query-directory.test.ts` in another process: hold a scratch
 * database of the directory given as argument, until it's killed.
 */
import { DuckDBInstance } from "@duckdb/node-api";

import { ScratchDatabases } from "../../src/cross-query/scratch-databases.ts";
import { sqlduckDefaultLogtapeLogger } from "../../src/logger/sqlduck-default-logtape-logger.ts";

const [directory = ""] = process.argv.slice(2);

const instance = await DuckDBInstance.create();
const conn = await instance.connect();

const scratch = new ScratchDatabases({
  directory,
  logger: sqlduckDefaultLogtapeLogger,
});
const name = scratch.createName();
await scratch.attach(name, instance);
await conn.run(
  `CREATE TABLE "${name}".t AS SELECT range AS id FROM range(1000000)`
);
await conn.run(`CHECKPOINT "${name}"`);

console.log("ready");

// Keeps the connection referenced: once garbage collected, the database is closed
// and its file is unlocked
setInterval(() => {
  void conn.run("SELECT 1");
}, 1000);
