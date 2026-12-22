/**
 * Whether Kysely refused to run a query, as the dialect doesn't support its
 * `inflightQueryAbortStrategy`. There is no error class for it.
 *
 * @internal
 */
export const isUnsupportedAbortStrategyError = (error: unknown): boolean =>
  error instanceof Error &&
  error.message.startsWith(
    "This dialect doesn't support `inflightQueryAbortStrategy`"
  );
