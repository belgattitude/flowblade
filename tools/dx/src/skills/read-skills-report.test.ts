import { describe, expect, it } from "vitest";

import { readSkillsReport } from "./read-skills-report.ts";

const passed = "✅ Validated 3 skill files — all passed";
const ignored = [
  "  ⚠ package.json: @tanstack/intent is not in devDependencies",
  '  ⚠ package.json: Missing "tanstack-intent" in keywords array',
].join("\n");

describe("readSkillsReport", () => {
  it("hides the warnings that don't apply to this repository", () => {
    expect(
      readSkillsReport(`${passed}\n\nWarnings:\n${ignored}\n`)
    ).toStrictEqual({ report: passed, blocking: [] });
  });

  it("keeps the other warnings", () => {
    const deprecated = "  ⚠ skills/a/SKILL.md:3: 'foo' is deprecated";

    expect(
      readSkillsReport(`${passed}\n\nWarnings:\n${ignored}\n${deprecated}\n`)
    ).toStrictEqual({
      report: `${passed}\n\nWarnings:\n${deprecated}`,
      blocking: [],
    });
  });

  it.each([
    "Skill code blocks were not typechecked: TypeScript 7.1.2 has no compiler API that Intent can use; install @typescript/typescript6 beside it",
    'package.json: "skills/a" is not covered by the "files" array — this skill won\'t be published',
  ])("fails on: %s", (warning) => {
    const { blocking } = readSkillsReport(
      `${passed}\n\nWarnings:\n${ignored}\n  ⚠ ${warning}\n`
    );

    expect(blocking).toStrictEqual([warning]);
  });
});
