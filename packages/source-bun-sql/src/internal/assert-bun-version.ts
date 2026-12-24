const MIN_MAJOR = 1;
const MIN_MINOR = 5;

/**
 * The `engines` of the package aren't enforced by the package managers.
 *
 * @throws {Error} on Node.js, or with a Bun older than 1.5
 *
 * @internal
 */
export const assertBunVersion = (
  runtime: { Bun?: { version: string } } = globalThis
): void => {
  const version = runtime.Bun?.version;
  const [major = 0, minor = 0] = (version ?? "").split(".").map(Number);
  if (major > MIN_MAJOR || (major === MIN_MAJOR && minor >= MIN_MINOR)) {
    return;
  }
  throw new Error(
    `@flowblade/source-bun-sql needs Bun ${MIN_MAJOR}.${MIN_MINOR} or newer, it runs on ${version === undefined ? "another runtime" : `Bun ${version}`}`
  );
};
