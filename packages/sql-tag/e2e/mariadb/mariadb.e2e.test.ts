import { inject } from "vitest";

import { connectMysql } from "../utils/connect-mysql";
import { defineDialectTests } from "../utils/define-dialect-tests";

defineDialectTests({
  name: "mariadb",
  dialect: "mysql",
  isLikeCaseSensitive: false,
  connect: async () => await connectMysql(inject("mariadb")),
});
