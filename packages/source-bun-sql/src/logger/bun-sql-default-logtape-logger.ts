import { getLogger } from "@logtape/logtape";

import { flowbladeLogtapeBunSqlConfig } from "../config/flowblade-logtape-bun-sql.config.ts";

export const bunSqlDefaultLogtapeLogger = getLogger(
  flowbladeLogtapeBunSqlConfig.categories
);
