#!/usr/bin/env node

/**
 * Checks the agent skills of the current package (`skills/<name>/SKILL.md`) with
 * the @tanstack/intent version pinned by @flowblade/dx: their format, their links
 * and their code examples, compiled against the types of the package.
 *
 * It also fails when the examples couldn't be compiled, or when a skill isn't in
 * the `files` of the package: intent only warns.
 *
 * @example dx-check-skills
 */

import { spawnSync } from "node:child_process";

import { readSkillsReport } from "../src/skills/read-skills-report.ts";
import { resolvePackageBin } from "./lib/run-package-bin.mjs";

const { status, stdout, stderr } = spawnSync(
  process.execPath,
  [
    resolvePackageBin("@tanstack/intent", "intent"),
    "maintainer",
    "validate",
    "skills",
    ...process.argv.slice(2),
  ],
  { encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } }
);

const { report, blocking } = readSkillsReport(`${stdout}${stderr}`);
console.log(report);

for (const warning of blocking) {
  console.error(`[@flowblade/dx] error: ${warning}`);
}
process.exit(blocking.length > 0 ? 1 : (status ?? 1));
