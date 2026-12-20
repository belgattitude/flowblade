import { getLogger } from "@logtape/logtape";

import { flowbladeLogtapeDatabricksConfig } from "../config/flowblade-logtape-databricks.config.ts";

export const databricksDefaultLogtapeLogger = getLogger(
  flowbladeLogtapeDatabricksConfig.categories
);
