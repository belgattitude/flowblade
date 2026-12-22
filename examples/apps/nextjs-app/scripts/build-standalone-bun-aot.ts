/**
 * Build the Next.js standalone output, then compile it into a single
 * executable with `bun compile` (AOT).
 *
 * Runs with node (tsx) or bun, from anywhere:
 *   tsx ./scripts/build-standalone-bun-aot.ts
 *
 * SKIP_NEXT_BUILD=1: reuse an existing standalone build (the Docker build
 * already ran it through turbo).
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
// Standalone output keeps the monorepo layout: the app is nested, and
// node_modules sits at the (traced) monorepo root.
const standaloneRoot = path.join(appDir, ".next", "standalone");
const standaloneApp = path.join(
  standaloneRoot,
  "examples",
  "apps",
  "nextjs-app"
);

const formatDuration = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;

const timings: { name: string; ms: number }[] = [];

/** Run a step, log and record how long it took (also when it fails). */
const timed = <T>(name: string, fn: () => T): T => {
  const start = performance.now();
  try {
    return fn();
  } finally {
    const ms = performance.now() - start;
    timings.push({ name, ms });
    console.log(`⏱  ${name}: ${formatDuration(ms)}`);
  }
};

const run = (
  command: string,
  args: string[],
  cwd: string,
  env: Record<string, string>
) => {
  console.log(`$ ${[command, ...args].join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} exited with code ${result.status}`);
  }
};

/**
 * bun compile embeds duckdb.node but not the shared library it links against
 * (libduckdb.dylib / .so / .dll). Find every one in the traced node_modules
 * (any platform, any version, hoisted or isolated linker).
 * Symlinks are not followed.
 */
const findDuckdbSharedLibraries = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return findDuckdbSharedLibraries(fullPath);
    }
    return entry.name.startsWith("libduckdb.") &&
      path.basename(directory).startsWith("node-bindings-") &&
      path.basename(path.dirname(directory)) === "@duckdb"
      ? [fullPath]
      : [];
  });

const totalStart = performance.now();

try {
  // oxlint-disable-next-line turbo/no-undeclared-env-vars -- this script is never run through turbo
  if (process.env.SKIP_NEXT_BUILD !== "1") {
    timed("clean .next", () =>
      rmSync(path.join(appDir, ".next"), { force: true, recursive: true })
    );
    timed("next build", () =>
      run("pnpm", ["run", "build-bun"], appDir, {
        NEXT_BUILD_OUTPUT: "standalone",
        NODE_ENV: "production",
      })
    );
  }

  // Next standalone output does not include public/ nor .next/static: copy them.
  timed("copy public and .next/static", () => {
    cpSync(path.join(appDir, "public"), path.join(standaloneApp, "public"), {
      recursive: true,
    });
    mkdirSync(path.join(standaloneApp, ".next"), { recursive: true });
    cpSync(
      path.join(appDir, ".next", "static"),
      path.join(standaloneApp, ".next", "static"),
      { recursive: true }
    );
  });

  const nodeModules = path.join(standaloneRoot, "node_modules");
  const duckdbLibs = timed("find libduckdb", () =>
    existsSync(nodeModules) ? findDuckdbSharedLibraries(nodeModules) : []
  );
  if (duckdbLibs.length === 0) {
    throw new Error(
      "no libduckdb shared library found in the standalone output"
    );
  }

  timed("bun compile", () =>
    run(
      "bun",
      [
        "compile",
        "--trim",
        //"--aot-allow-code-from-disk",
        "./server.js",
        ".next/server/**/*.js",
        "--asset",
        ".next",
        "--asset",
        "public",
        ...duckdbLibs.flatMap((file) => ["--asset", file]),
      ],
      standaloneApp,
      { NODE_ENV: "production" }
    )
  );
} catch (error) {
  console.error(
    `error: ${error instanceof Error ? error.message : String(error)}`
  );
  process.exitCode = 1;
} finally {
  const total = performance.now() - totalStart;
  console.log("\nTimings:");
  for (const { name, ms } of timings) {
    console.log(`  ${name.padEnd(32)} ${formatDuration(ms).padStart(8)}`);
  }
  console.log(`  ${"total".padEnd(32)} ${formatDuration(total).padStart(8)}`);
}
