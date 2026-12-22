import oracledb from "oracledb";
import type { BindParameters } from "oracledb";
import { inject } from "vitest";

import { defineDialectTests } from "../utils/define-dialect-tests";

defineDialectTests({
  dialect: "oracle",
  isLikeCaseSensitive: true,
  hasIgnoreCase: false,
  // Oracle refuses a double quote in a name, even escaped
  tableName: "we`i[r]d t",
  connect: async () => {
    const { host, port, database, username, password } = inject("oracle");
    const connection = await oracledb.getConnection({
      user: username,
      password,
      connectString: `${host}:${port}/${database}`,
    });
    return {
      run: async (text, values) => {
        const { rows } = await connection.execute<Record<string, unknown>>(
          text,
          values as BindParameters,
          { outFormat: oracledb.OUT_FORMAT_OBJECT, autoCommit: true }
        );
        return rows ?? [];
      },
      close: async () => await connection.close(),
    };
  },
});
