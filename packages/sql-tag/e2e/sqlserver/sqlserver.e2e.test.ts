import * as tedious from "tedious";
import { inject } from "vitest";

import { defineDialectTests } from "../utils/define-dialect-tests";
import type { DialectConnection } from "../utils/define-dialect-tests";

type Column = { metadata: { colName: string }; value: unknown };

const run = async (
  connection: tedious.Connection,
  text: string,
  values: unknown[]
) => {
  const { promise, resolve, reject } =
    Promise.withResolvers<Record<string, unknown>[]>();
  const rows: Record<string, unknown>[] = [];
  const request = new tedious.Request(text, (error) => {
    if (error) {
      reject(error);
    } else {
      resolve(rows);
    }
  });
  for (const [i, value] of values.entries()) {
    const type =
      typeof value === "number" ? tedious.TYPES.Int : tedious.TYPES.NVarChar;
    request.addParameter(`p${i + 1}`, type, value);
  }
  request.on("row", (columns: Column[]) => {
    rows.push(
      Object.fromEntries(
        columns.map(({ metadata, value }) => [metadata.colName, value])
      )
    );
  });
  connection.execSql(request);
  return await promise;
};

const connect = async (): Promise<DialectConnection> => {
  const { host, port, database, username, password } = inject("sqlserver");
  const connection = new tedious.Connection({
    server: host,
    authentication: {
      type: "default",
      options: { userName: username, password },
    },
    options: { database, port, trustServerCertificate: true, encrypt: false },
  });
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  // eslint-disable-next-line promise/prefer-await-to-callbacks -- api of tedious
  connection.connect((error) => {
    if (error) {
      reject(error);
    } else {
      resolve(undefined);
    }
  });
  await promise;
  return {
    run: async (text, values) => await run(connection, text, values),
    close: () => {
      connection.close();
    },
  };
};

defineDialectTests({
  dialect: "sqlserver",
  isLikeCaseSensitive: false,
  connect,
});
