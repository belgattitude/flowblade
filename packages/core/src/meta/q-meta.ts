/* oxlint-disable typescript/no-deprecated -- support legacy SQL spans and constructor input */
import type { QColumnModel } from "../cm/q-column-model";
import type {
  TransactionAccessMode,
  TransactionIsolationLevel,
} from "../datasource/transaction.interface";

export interface QMetaMapSpan {
  type: "map";
  /**
   * Time in milliseconds
   */
  timeMs: number;
}

/**
 * A column of the result of a query, see `QMetaSqlSpan.columns`.
 *
 * @deprecated Use `QMeta.columnModel`.
 */
export interface QMetaSqlColumn {
  /**
   * Name of the column, as returned by the database (duplicates are
   * deduplicated by the datasource when the driver does, ie: "a", "a:1").
   */
  name: string;
  /**
   * SQL type of the column, as reported by the datasource
   * (ie: "INTEGER", "VARCHAR", "DECIMAL(10,2)"). A string, never a driver
   * object, so the meta stays serializable. Nested types keep their
   * structure, DuckDB always quotes their field names (ie: `STRUCT("x" INTEGER)`).
   */
  type: string;
  /**
   * Numeric id of the type, specific to the datasource driver, to branch on
   * the type without parsing `type` (ie: DuckDB: `DuckDBTypeId` of
   * `@duckdb/node-api`, 4 for INTEGER, 17 for VARCHAR). Undefined when the
   * datasource has no such id.
   */
  typeId?: number;
}

export interface QMetaSqlSpan {
  type: "sql";
  sql: string;
  params: readonly unknown[];
  /**
   * Time to run the query in milliseconds, without `acquireTimeMs` when set.
   */
  timeMs: number;
  /**
   * Time in milliseconds the query waited for a connection before it could run,
   * or until it gave up: for a free one of the pool, the end of a transaction,
   * or its turn on a shared connection. Undefined when the datasource can't
   * tell (ie: Databricks): it's then part of `timeMs`.
   */
  acquireTimeMs?: number;
  affectedRows: number;
  /**
   * Number of retries after a conflict (see the `retry` option of the query),
   * set when retried: the span is the one of the last attempt.
   */
  retries?: number;
  /**
   * Columns (name and SQL type) of the result, in order, also set when the
   * query returns no row. Only set by the datasources able to report them
   * (ie: DuckDB), otherwise undefined.
   *
   * @deprecated Use `QMeta.columnModel`; columns are retained only for
   * compatibility with callers supplying legacy spans.
   */
  columns?: readonly QMetaSqlColumn[];
}

export interface QMetaCustomSpan<T extends string> {
  type: T;
  timeMs: number;
  affectedRows: number;
}

export type QMetaSpan<TCustom extends string = string> =
  | QMetaKnownSpan
  | QMetaCustomSpan<TCustom>;

export interface QMetaMaterializationSpan {
  type: "materialization";
  /**
   * DDL used to create the materialized table
   */
  ddl: string;
  timeMs: number;
  affectedRows: number;
  /**
   * Full name of the materialized table
   */
  tableName: string;
  /**
   * Name of the source the table was materialized from (ie: the alias of a
   * `CrossQuery` source).
   */
  alias?: string;
  /**
   * Database the table was loaded from, ie: `kysely/pg`, `kysely/mssql`.
   */
  sourceDatabase?: string;
  /**
   * How the table was obtained:
   * - `loaded`: created for the run, and dropped afterwards,
   * - `cache-miss`: created for the run, and kept for the next ones,
   * - `cache-hit`: already materialized by a previous run, no load,
   * - `cache-shared`: waited for the load of a concurrent run,
   * - `deduped`: same without cache, the table is dropped afterwards.
   */
  origin?: "loaded" | "cache-miss" | "cache-hit" | "cache-shared" | "deduped";
}

/**
 * Span of a transaction (`transaction()` / `transactionOrThrow()`), the
 * queries run in the transaction have their own spans.
 */
export interface QMetaTransactionSpan {
  type: "transaction";
  /**
   * How the transaction ended: committed, rolled back (the callback threw or
   * called `tx.rollback()`) or failed (couldn't begin, commit or roll back).
   */
  status: "committed" | "rolled back" | "failed";
  /**
   * Time spent to begin and end (commit / rollback) the transaction in
   * milliseconds, the queries time is in their own spans.
   */
  timeMs: number;
  /**
   * Time in milliseconds the transaction waited for its connection before it
   * could begin, or until it gave up. Only set by the datasources able to tell
   * (ie: DuckDB): it's otherwise part of `timeMs`.
   */
  acquireTimeMs?: number;
  isolationLevel?: TransactionIsolationLevel;
  accessMode?: TransactionAccessMode;
  /**
   * Number of retries after a conflict (see the `retry` option), set when
   * retried: the spans are the ones of the last attempt.
   */
  retries?: number;
}

/**
 * Span of a savepoint (ie: `tx.savepoint()`), the queries run in the
 * savepoint have their own spans.
 */
export interface QMetaSavepointSpan {
  type: "savepoint";
  /**
   * Name of the savepoint (its label, not the SQL identifier).
   */
  name: string;
  /**
   * How the savepoint ended: released, rolled back (the callback threw or a
   * query failed in the savepoint) or failed (couldn't be created, rolled
   * back or released).
   */
  status: "released" | "rolled back" | "failed";
  /**
   * Time spent to create and end (release / rollback) the savepoint in
   * milliseconds, the queries time is in their own spans.
   */
  timeMs: number;
}

/**
 * Spans with a dedicated shape, discriminated by their `type`.
 */
export type QMetaKnownSpan =
  | QMetaSqlSpan
  | QMetaMapSpan
  | QMetaMaterializationSpan
  | QMetaTransactionSpan
  | QMetaSavepointSpan;

/**
 * Span shape for a given span type: the known shape when there is one,
 * otherwise a custom span (which always carries `affectedRows`).
 */
export type QMetaSpanOfType<TType extends string> =
  TType extends QMetaKnownSpan["type"]
    ? Extract<QMetaKnownSpan, { type: TType }>
    : QMetaCustomSpan<TType>;

const hasParams = (
  span: QMetaSpan
): span is QMetaSpan & { params: readonly unknown[] } =>
  "params" in span && Array.isArray(span.params);

const hasColumns = (
  span: QMetaSpan
): span is QMetaSpan & { columns: readonly QMetaSqlColumn[] } =>
  "columns" in span && Array.isArray(span.columns);

/**
 * Store an immutable snapshot of the span: the caller's object is left untouched
 * and the stored span (and its `params` and `columns`, if any) can't be modified afterwards.
 * The freeze is shallow on purpose, spans may hold class instances or functions.
 */
const freezeSpan = <T extends QMetaSpan>(span: T): T => {
  if (
    Object.isFrozen(span) &&
    (!hasColumns(span) ||
      (Object.isFrozen(span.columns) && span.columns.every(Object.isFrozen)))
  ) {
    return span;
  }
  const copy: Record<string, unknown> = { ...span };
  if (hasParams(span)) {
    copy.params = Object.freeze([...span.params]);
  }
  if (hasColumns(span)) {
    copy.columns = Object.freeze(
      span.columns.map((c) => Object.freeze({ ...c }))
    );
  }
  return Object.freeze(copy) as T;
};

type ConstructorParams = {
  /**
   * The result columns as an iterable `QColumnModel` with its model methods.
   */
  columnModel?: QColumnModel;
  /** @deprecated Use `columnModel`. */
  cm?: QColumnModel;
  spans?: QMetaSpan | QMetaSpan[];
  name?: string;
};

export type QMetaJsonifiable = {
  name?: string;
  spans: QMetaSpan[];
  /** Plain ordered column data; serialization does not preserve model methods. */
  columnModel?: QColumnModel["columns"];
};

export class QMeta {
  readonly #name: string | undefined;
  readonly #columnModel: QColumnModel | undefined;

  get name(): string | undefined {
    return this.#name;
  }

  /**
   * The result columns as an iterable `QColumnModel`, or `undefined` when the
   * datasource did not provide a model.
   */
  get columnModel(): QColumnModel | undefined {
    return this.#columnModel;
  }

  private readonly spans: QMetaSpan[] = [];

  /**
   * Construct a new span
   *
   * @example
   * ```typescript
   * const sqlSpan: QMetaSqlSpan = {
   *    type: 'sql',
   *    sql: 'SELECT * FROM users',
   *    params: [],
   *    timeMs: 12,
   *    affectedRows: 10
   * }
   * const meta = new QMeta({
   *   spans: sqlSpan
   * });
   * ```
   *
   * A result can also carry a `QColumnModel`, which remains an iterable model
   * with its methods (rather than a plain array):
   *
   * ```typescript
   * import { QColumnModel } from "@flowblade/core";
   *
   * const meta = new QMeta({
   *   name: "users",
   *   columnModel: QColumnModel.from([{ id: "name", type: "string" }]),
   * });
   * for (const column of meta.columnModel ?? []) {
   *   console.log(column.id, column.type.kind);
   * }
   * ```
   */
  constructor(params: ConstructorParams) {
    const { spans, name, columnModel, cm } = params;
    if (Array.isArray(spans)) {
      this.spans.push(...spans.map(freezeSpan));
    } else if (spans !== undefined) {
      this.spans.push(freezeSpan(spans));
    }
    this.#name = name;
    this.#columnModel = columnModel ?? cm;
  }
  getSpans = (): Readonly<QMetaSpan>[] => this.spans;

  /**
   * Return the most recent span or undefined there isn't any
   */
  getLatestSpan = (): Readonly<QMetaSpan> | undefined => this.spans.at(-1);

  /**
   * Return spans by type 'sql', 'map', or any custom type.
   * The returned span type is narrowed by `type`; custom types expose `affectedRows`.
   */
  getSpansByType = <TType extends string>(
    type: TType
  ): Readonly<QMetaSpanOfType<TType>>[] =>
    this.spans.filter((span) => span.type === type) as Readonly<
      QMetaSpanOfType<TType>
    >[];

  /**
   * @example
   * ```typescript
   * const meta = new QMeta();
   * meta.addSpan({
   *    type: 'sql',
   *    sql: 'SELECT * FROM users',
   *    params: [],
   *    timeMs: 13,
   *    affectedRows: 10
   * });
   * ```
   */
  addSpan = (span: QMetaSpan): void => {
    this.spans.push(freezeSpan(span));
  };

  /**
   * Insert a span at the beginning, before any existing span.
   *
   * @example
   * ```typescript
   * const meta = new QMeta({ spans: sqlSpan });
   * meta.prependSpan({
   *    type: 'materialization',
   *    ddl: 'CREATE TABLE ...',
   *    tableName: 'users',
   *    timeMs: 13,
   *    affectedRows: 10
   * });
   * meta.getSpans()[0]?.type; // 'materialization'
   * ```
   */
  prependSpan = (span: QMetaSpan): void => {
    this.spans.unshift(freezeSpan(span));
  };

  /**
   * Return a new instance of QMeta with the provided span added.
   *
   * @example
   * ```typescript
   * const sqlSpan: QMetaSqlSpan = {
   *    type: 'sql',
   *    sql: 'SELECT * FROM users',
   *    params: [],
   *    timeMs: 13,
   *    affectedRows: 10
   * }
   * const meta = new QMeta({
   *   spans: sqlSpan
   * });
   * const newMeta = meta.withSpan({
   *   type: 'transform',
   *   name: 'calculate user discount',
   *   timeMs: 14,
   * });
   * ```
   */
  withSpan = (span: QMetaSpan): QMeta => {
    const meta = new QMeta({
      name: this.name,
      spans: this.spans,
      columnModel: this.columnModel,
    });
    meta.addSpan(span);
    return meta;
  };

  /**
   * Return a new metadata instance with a replacement column model. Pass
   * `undefined` to clear the model.
   */
  withColumnModel = (columnModel?: QColumnModel): QMeta =>
    new QMeta({
      name: this.name,
      spans: this.spans,
      columnModel,
    });
  /**
   * Return the total time of all spans, without the time waiting for a
   * connection when it's reported (`acquireTimeMs`).
   *
   * @example
   * ```typescript
   * const meta = new QMeta({}).withSpan({
   *   type: 'map',
   *   timeMs: 1000,
   * }).withSpan({
   *   type: 'map',
   *   timeMs: 2000,
   * });
   * console.log(meta.getTotalTimeMs()); // 3000
   * ```
   */
  getTotalTimeMs = (): number =>
    Math.round(this.spans.reduce((acc, span) => acc + span.timeMs, 0));

  /**
   * Provide a JSON serializable representation of the QMeta instance.
   * @see https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/stringify#description
   */
  toJSON = (): QMetaJsonifiable => {
    const { name } = this;
    const json: QMetaJsonifiable = { spans: this.spans };
    if (name !== undefined) {
      json.name = name;
    }
    if (this.columnModel !== undefined) {
      json.columnModel = this.columnModel.toJSON();
    }
    return json;
  };
}
