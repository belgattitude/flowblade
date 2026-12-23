import type { DialectAdapter, InflightQueryAbortStrategy } from "kysely";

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

const refused = new WeakMap<DialectAdapter, Set<InflightQueryAbortStrategy>>();

/**
 * Remember that a dialect doesn't support a strategy.
 *
 * @internal
 */
export const addRefusedStrategy = (
  adapter: DialectAdapter,
  strategy: InflightQueryAbortStrategy
): void => {
  refused.set(adapter, new Set(refused.get(adapter)).add(strategy));
};

/**
 * Whether the dialect has already refused the strategy.
 *
 * @internal
 */
export const isRefusedStrategy = (
  adapter: DialectAdapter,
  strategy: InflightQueryAbortStrategy
): boolean => refused.get(adapter)?.has(strategy) === true;
