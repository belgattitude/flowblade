import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { defineDialectTests } from "./utils/define-dialect-tests";

defineDialectTests({
  dialect: "sqlite",
  isLikeCaseSensitive: false,
  connect: () => {
    const db = new DatabaseSync(":memory:");
    return {
      run: (text, values) =>
        db.prepare(text).all(...(values as SQLInputValue[])),
      close: () => {
        db.close();
      },
    };
  },
});
