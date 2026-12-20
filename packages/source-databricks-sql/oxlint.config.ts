import { oxlintDefaultConfig } from "@flowblade/dx";
import { defineConfig } from "@flowblade/dx/oxlint";

export default defineConfig({
  extends: [oxlintDefaultConfig],
  plugins: [],
  overrides: [
    {
      files: ["*.ts"],
      rules: {
        "typescript/require-await": "off",
      },
    },
    {
      // Fake session and tests: promise gates, non-Error rejections and
      // throwaway error classes are intended
      files: ["*.test.ts", "tests/**/*.ts"],
      plugins: ["vitest"],
      rules: {
        "unicorn/consistent-function-scoping": "off",
        "vitest/require-mock-type-parameters": "off",
        "promise/avoid-new": "off",
        "typescript/only-throw-error": "off",
        "unicorn/custom-error-definition": "off",
        "vitest/prefer-called-with": "off",
      },
    },
  ],
});
