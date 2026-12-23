import browserslistToEsbuild from "browserslist-to-esbuild";
import type { Check, SizeLimitConfig } from "size-limit";

type SizeCheck<TLimit> = Omit<Check, "brotli" | "gzip" | "limit"> & {
  limit: TLimit;
};

/**
 * Checks of a package that only runs on Node.js (or Bun).
 */
export type NodeSizeLimitParams = {
  platform: "node";
  /** `limit` is the minified size, not compressed. */
  checks: SizeCheck<string>[];
};

/**
 * Checks of a package that also runs in a browser or on the edge.
 */
export type NeutralSizeLimitParams = {
  platform: "neutral";
  checks: SizeCheck<{
    /** Size to download: minified and compressed with brotli. */
    compressed: string;
    /** Size to parse: minified. */
    uncompressed: string;
  }>[];
};

export type CreateSizeLimitConfigParams =
  | NodeSizeLimitParams
  | NeutralSizeLimitParams;

let browserslistLogged = false;

const withBrowserslistTarget = (check: Check): Check => {
  return {
    ...check,
    modifyRolldownConfig: (config: { transform?: object }) => {
      // rolldown (oxc) accepts the esbuild targets syntax
      const target = browserslistToEsbuild();
      // Logged when measuring (not when the config is imported), on stderr to
      // keep the `--json` output parsable
      if (!browserslistLogged) {
        browserslistLogged = true;
        console.error(
          `[@flowblade/dx] size-limit browserslist enabled, target: ${target.join(", ")}`
        );
      }
      const modified = {
        ...config,
        transform: { ...config.transform, target },
      };
      return check.modifyRolldownConfig
        ? check.modifyRolldownConfig(modified)
        : modified;
    },
  };
};

/**
 * size-limit config of a package, with the sizes that matter on its platform:
 *
 * - "node": the uncompressed size, the code is read from the disk.
 * - "neutral": the compressed and the uncompressed sizes, as two checks. The
 *   package is bundled for the browsers of its `.browserslistrc` (resolved from
 *   the current working directory).
 *
 * @example
 * ```typescript
 * export default createSizeLimitConfig({
 *   platform: "neutral",
 *   checks: [
 *     {
 *       name: "Import * (ESM)",
 *       path: ["dist/index.js"],
 *       import: "*",
 *       limit: { compressed: "7 kB", uncompressed: "25 kB" },
 *     },
 *   ],
 * });
 * ```
 */
export const createSizeLimitConfig = (
  params: CreateSizeLimitConfigParams
): SizeLimitConfig => {
  if (params.platform === "node") {
    return params.checks.map((check) => {
      return { ...check, brotli: false };
    });
  }
  return params.checks.flatMap(({ limit, ...check }) => {
    const name = check.name ?? String(check.path);
    return [
      { ...check, name: `${name}, compressed`, limit: limit.compressed },
      {
        ...check,
        name: `${name}, uncompressed`,
        limit: limit.uncompressed,
        brotli: false,
      },
    ].map(withBrowserslistTarget);
  });
};
