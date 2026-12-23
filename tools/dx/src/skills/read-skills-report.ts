const ignoredWarnings = [
  // Our packages aren't listed on the registry of TanStack, on purpose
  'Missing "tanstack-intent" in keywords array',
  // It's a dependency of @flowblade/dx
  "@tanstack/intent is not in devDependencies",
];

/** Only warnings for `intent`, but the skills would be wrong or not published. */
const blockingWarnings = [
  "Skill code blocks were not typechecked",
  'is not covered by the "files" array',
];

/**
 * Read the output of `intent maintainer validate`: what to print, and the
 * warnings that must fail the check.
 */
export const readSkillsReport = (
  output: string
): { report: string; blocking: string[] } => {
  const lines = output
    .split("\n")
    .filter(
      (line) => !ignoredWarnings.some((warning) => line.includes(warning))
    );
  const hasWarnings = lines.some((line) => line.trimStart().startsWith("⚠ "));
  return {
    report: lines
      .filter((line) => hasWarnings || line.trim() !== "Warnings:")
      .join("\n")
      .trim(),
    blocking: lines
      .filter((line) =>
        blockingWarnings.some((warning) => line.includes(warning))
      )
      .map((line) => line.replace("⚠", "").trim()),
  };
};
