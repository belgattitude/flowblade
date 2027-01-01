import { readFileSync, writeFileSync } from "node:fs";

import { execaSync } from "execa";

import { fixSqlServerNullUniqueIndexes } from "./hacks/fix-sql-server-null-unique-indexes";
import type { ILogger } from "./logger/logger.interface";

export class PrismaDdl {
  public readonly logger: ILogger;
  constructor(logger: ILogger) {
    this.logger = logger;
  }

  getDdl = (): string => {
    this.execPrismaCliOrThrow(
      "pnpm prisma format",
      "Formatting prisma schema failed"
    );
    const { stdout } = this.execPrismaCliOrThrow(
      "pnpm prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script",
      `Cannot generate initial migration ddl from schema.prisma`
    );

    const creationDdls = stdout
      .replaceAll(/^-- .*/gm, "")
      .split(/;/)
      .map((line) => {
        const sanitized = line.trim();
        return sanitized === "" ? null : sanitized;
      })
      .filter((v) => v?.toUpperCase().match(/^(ALTER|CREATE) /))
      .filter((v) => v !== null);

    const hackedDdls = fixSqlServerNullUniqueIndexes(creationDdls);

    return hackedDdls.join("\nGO\n");
  };

  /**
   *
   * @throws Error
   */
  createDdlFile = (outputFile = "prisma/schema.prisma") => {
    const { log } = this.logger;
    log("info", "Running create ddl...");

    const createTablesStr = this.getDdl();

    let currentContent: string;
    try {
      currentContent = readFileSync(outputFile, {
        encoding: "utf-8",
        flag: "r",
      });
    } catch {
      log("info", "Skipping writing ddl to file");
      currentContent = "";
    }

    if (currentContent.trim() === createTablesStr.trim()) {
      log("info", "No changes detected in the sqlproj generated ddl.");
    } else {
      try {
        writeFileSync(outputFile, createTablesStr, {
          encoding: "utf-8",
        });
      } catch (error) {
        throw new Error(`Can't write the generated ddl to "${outputFile}"`, {
          cause: error,
        });
      }
      log("success", `Written ddl in ${outputFile} !`);
    }
  };

  execPrismaCliOrThrow = (cmd: string, errorMsg: string) => {
    const result = execaSync(cmd, {
      shell: true,
      reject: false,
      encoding: "utf8",
      env: { PRISMA_DISABLE_AI_AGENT_CHECK: "true" },
    });
    if (result.exitCode !== 0) {
      throw new Error(`${errorMsg} (${result.command})\n${result.stderr}`);
    }
    return result;
  };
}
