import { type Err, type Ok, Result } from "better-result";

import type { QColumnModel } from "../cm/q-column-model";
import type { QGetOrThrowErrorFactories } from "../errors/q-error-factories";
import { qErrorToException } from "../errors/q-error-to-exception";
import { QMeta, type QMetaJsonifiable } from "../meta/q-meta";
import type { MapFailedQError, QError } from "./types";

/**
 * Shape of the result data, used by `map()`:
 * - "many": an array of rows (ie: `query()`)
 * - "one": a single row or null (ie: `queryOne()`)
 */
export type QResultShape = "many" | "one";

type QErrorJsonifiable<TError> = TError extends QError
  ? Omit<TError, "cause" | "name" | "stack" | "statusCode">
  : TError;

interface ConstructorParams<TData, TError extends QError | undefined> {
  meta?: QMeta;
  data?: TData;
  error?: TError;
  /**
   * Shape of the data. When omitted, it's "one" for a data that is neither
   * an array, null nor undefined, otherwise "many". Set "one" when the
   * data can be null.
   */
  shape?: QResultShape;
}

type InnerOkPayload<TData> = {
  rows: TData;
  meta: QMeta;
};

/**
 * Row type of the result data: the array item for "many" results,
 * the non-null row for "one" results.
 */
type QResultRow<TData> = TData extends readonly (infer TRow)[]
  ? TRow
  : Exclude<TData, null | undefined>;

/**
 * Data type after `map()`: an array for "many" results, the mapped row
 * (or null) for "one" results.
 */
type QResultMappedData<TData, TMappedRow> = TData extends readonly unknown[]
  ? TMappedRow[]
  : TData extends null | undefined
    ? TData
    : TMappedRow;

export type QResultJsonifiable<
  out TData,
  out TError extends QError | undefined,
> = {
  data?: TData;
  error?: QErrorJsonifiable<TError>;
  meta: QMetaJsonifiable;
};

class QResultImpl<out TData, out TError extends QError | undefined> {
  /**
   * Utility getter to infer the value type of the result.
   * Note: this getter does not hold any value, it's only used for type inference.
   */
  declare $inferData: TData;

  /**
   * Utility getter to infer the error type of the result.
   * Note: this getter does not hold any value, it's only used for type inference.
   */
  declare $inferError: TError;

  readonly #meta: QMeta;

  readonly #shape: QResultShape;

  readonly #innerResult:
    | Ok<InnerOkPayload<TData>, TError>
    | Err<InnerOkPayload<TData>, TError>;

  /**
   * Create a new QResult object.
   *
   * @example
   * ```typescript
   *  const initialSqlSpan: QMetaSqlSpan = {
   *    type: 'sql',
   *    timeMs: 13,
   *    sql: 'SELECT name FROM users',
   *    affectedRows: 10,
   *    params: [],
   *  };
   *
   *  type SuccessPayload = [{ name: string }];
   *
   *  // Example for a successful result
   *  const successResult = new QResult({
   *     data: [{ name: 'Seb' }],
   *     meta: new QMeta({
   *        spans: initialSqlSpan,
   *     }),
   *  });
   *
   *  // 👇 You can destructure data, meta and error
   *
   *  const { data, meta, error } = successResult;
   *  if (error) {
   *    // typed in this case to QError, data is undefined
   *    console.error(error.code, error.message);
   *  } else {
   *    // 👇 checking error narrows data to SuccessPayload
   *    console.log(data); // [{ name: 'Seb' }]
   *  }
   *
   *  const failureResult = new QResult<SuccessPayload, QError>({
   *    error: {
   *       message: 'Error message',
   *       code: 'QUERY_FAILED',
   *    },
   *    meta: new QMeta({
   *       spans: initialSqlSpan,
   *    }),
   *  });
   *
   *  failureResult.isError()     // 👈 true
   *  failureResult.error         // 👈 QError
   *  failureResult.data          // 👈 undefined
   *
   * ```
   */
  constructor(params: ConstructorParams<TData, TError>) {
    this.#meta =
      params.meta ??
      new QMeta({
        name: "default",
      });
    const { data } = params;
    this.#shape =
      params.shape ??
      (data === undefined || data === null || Array.isArray(data)
        ? "many"
        : "one");

    this.#innerResult =
      params.error === undefined
        ? Result.ok({
            meta: this.#meta,
            rows: params.data as TData,
          })
        : Result.err(params.error);
  }

  /**
   * Return meta information about the query result.
   *
   * This generally includes the query execution time,
   * affected rows, and other metadata.
   *
   * @example
   * ```typescript
   *  const initialSqlSpan: QMetaSqlSpan = {
   *     type: 'sql',
   *     timeMs: 10.334,
   *     sql: 'SELECT name FROM users',
   *     affectedRows: 10,
   *     params: [],
   *   };
   *
   *  const result = new QResult({
   *     data: [{ name: 'Seb' }],
   *     meta: new QMeta({
   *        spans: initialSqlSpan,
   *     }),
   *  });
   *
   *  const { meta } = result;
   * ```
   */
  get meta(): QMeta {
    return this.#meta;
  }

  /**
   * Access the success data or undefined
   */
  get data(): TData | undefined {
    if (this.#innerResult.isOk()) {
      return this.#innerResult.value.rows;
    }
    return undefined;
  }

  /**
   * Access the error data or undefined
   */
  get error(): TError | undefined {
    if (this.#innerResult.isOk()) {
      return undefined;
    }
    return this.#innerResult.error;
  }

  /**
   * Check whether the result is a success, narrows `data` like checking
   * `error`.
   *
   * @example
   * ```typescript
   * const result = await ds.query(query);
   * if (result.isOk()) {
   *   // result.data: Row[], result.error: undefined
   * }
   * ```
   */
  isOk(): this is QResultOk<TData> {
    return this.#innerResult.isOk();
  }

  /**
   * Check whether the result is an error, narrows `error` and `data` like
   * checking `error`.
   *
   * @example
   * ```typescript
   * const result = await ds.query(query);
   * if (result.isError()) {
   *   // result.error: QError, result.data: undefined
   *   console.error(result.error.code);
   * }
   * ```
   */
  isError(): this is QResultErr<NonNullable<TError>> {
    return this.#innerResult.isErr();
  }

  /**
   * Transforms the rows of a successful result using the transform callback.
   *
   * For results holding an array of rows (ie: `query()`), each row is
   * transformed. For results holding a single row (ie: `queryOne()`), the row
   * is transformed and null is kept as is.
   *
   * The transform function will add a span to the metas to allow access to metrics
   * and clears `meta.columnModel`, because the mapped rows may have a different
   * shape. Pass a replacement model as the second argument when it is known.
   *
   * @example
   * ```typescript
   * import { QColumnModel } from "@flowblade/core";
   *
   * const model = QColumnModel.from([{ id: "key", type: "string" }]);
   * const mapped = result.map((row) => ({ key: String(row.id) }), model);
   * ```
   *
   * Map transform is never applied on failure results. When the transform
   * throws, an error result is returned with code "MAP_FAILED" and the
   * thrown error as cause.
   *
   * @example
   * ```typescript
   *  const result = new QResult({
   *     data: [{ name: 'Seb' }],
   *  });
   *
   *  const newResult = result.map((row) => {
   *    // A throwing transform returns an error result (code "MAP_FAILED")
   *    return {
   *      name: row.name.length,
   *      capitalized: row.name.toUpperCase(),
   *    };
   * });
   *
   * // 👇 Type of the new result will properly be inferred as
   * // QResult<{ name: number; capitalized: string }[], QError>
   *
   * // 👇 A new span of type 'map' will be appended to the meta, allowing
   * //    access to performance metrics
   *
   * console.log(newResult.meta.getLatestSpan()); // { type: 'map', timeMs: 10 }
   *
   * // 👇 With a single row result, ie: QResult<{ name: string } | null, QError>
   * const { data } = (await ds.queryOne(query)).map((row) => ({
   *   capitalized: row.name.toUpperCase(),
   * }));
   * // data: { capitalized: string } | null
   * ```
   */
  map = <TMappedRow extends Record<string, unknown>>(
    transformFn: (row: QResultRow<TData>) => TMappedRow,
    columnModel?: QColumnModel
  ): QResult<
    QResultMappedData<TData, TMappedRow>,
    TError | MapFailedQError
  > => {
    type TMappedData = QResultMappedData<TData, TMappedRow>;
    type TMappedError = TError | MapFailedQError;
    const start = Date.now();
    const shape = this.#shape;
    if (this.#innerResult.isOk()) {
      let returned: unknown;
      let err: MapFailedQError | undefined;
      const { rows } = this.#innerResult.value;
      try {
        if (shape === "one") {
          returned =
            rows === null || rows === undefined
              ? rows
              : transformFn(rows as QResultRow<TData>);
        } else {
          if (!Array.isArray(rows)) {
            throw new TypeError(
              `QResult.map(): expected data to be an array of rows, received ${rows === null ? "null" : typeof rows}`
            );
          }
          returned = rows.map((row: QResultRow<TData>) => transformFn(row));
        }
      } catch (error) {
        let message: string;
        if (error instanceof Error) {
          ({ message } = error);
        } else if (typeof error === "string") {
          message = error;
        } else {
          message = "mapper: unknown error";
        }
        err = {
          message,
          code: "MAP_FAILED",
          cause: error,
        };
      }
      const meta = this.#meta
        .withColumnModel(columnModel)
        .withSpan({ type: "map", timeMs: Date.now() - start });
      if (err === undefined) {
        return new QResultImpl<TMappedData, TMappedError>({
          data: returned as TMappedData,
          meta,
          shape,
        }) as QResult<TMappedData, TMappedError>;
      }
      return new QResultImpl<TMappedData, TMappedError>({
        meta,
        error: err,
        shape,
      }) as QResult<TMappedData, TMappedError>;
    }
    return new QResultImpl<TMappedData, TMappedError>({
      meta: this.#meta,
      error: this.#innerResult.error,
      shape,
    }) as QResult<TMappedData, TMappedError>;
  };

  /**
   * Get (unwrap) the success value or throw, depending on the error `code`:
   * - "QUERY_FAILED": a `QErrors.QueryFailed`, the driver error as cause,
   * - "QUERY_CONFLICT": a `QErrors.QueryConflict`, the driver error as cause,
   * - "ABORTED": a `QErrors.Aborted`, the abort reason as cause,
   * - "TOO_MANY_RESULTS": the `QErrors.TooManyResults` cause itself,
   * - "MAP_FAILED": an Error with the transform error as cause.
   *
   * To throw your own errors, pass `onError` / `onTooManyResults` factories
   * (same style as `queryOneOrThrow()`), or a function receiving the QError.
   *
   * @example
   * ```typescript
   * import { HttpInternalServerError, HttpServiceUnavailable } from "@httpx/exception";
   *
   * const failureResult = new QResult<SuccessPayload, QError>({
   *   error: {
   *     message: "Error message",
   *     code: "QUERY_FAILED",
   *   },
   * });
   *
   * failureResult.getOrThrow(); // 👈 throw QErrors.QueryFailed('Query failed: Error message')
   *
   * // 👇 Throw your own errors, the default one is available as cause
   * failureResult.getOrThrow({
   *   // query failures ("QUERY_FAILED", "ABORTED", "MAP_FAILED")
   *   onError: ({ error, qError }) =>
   *     qError.code === "ABORTED"
   *       ? new HttpServiceUnavailable({ cause: error })
   *       : new HttpInternalServerError({ cause: error }),
   *   // more than one row (queryOne() results)
   *   onTooManyResults: ({ error, rowCount }) =>
   *     new HttpInternalServerError({
   *       message: `Expected one row, got ${rowCount}`,
   *       cause: error,
   *     }),
   * });
   *
   * // 👇 Or with a function receiving the QError
   * failureResult.getOrThrow((qErr) => {
   *   return new HttpServiceUnavailable({ cause: new Error(qErr.message) });
   * });
   * ```
   *
   * @throws Error if the result is a failure
   *
   * @deprecated Use the datasource throwing methods instead:
   * - `ds.queryOrThrow(query)` instead of `(await ds.query(query)).getOrThrow()`
   * - `ds.queryOneOrThrow(query, { defaultValue: null })` instead of
   *   `(await ds.queryOne(query)).getOrThrow()`
   * - or check `error` / `isError()` before accessing `data`.
   *
   * By default they throw the same errors, but unlike `getOrThrow()` they
   * apply the datasource `defaultOptions` error factories. To keep the
   * default errors, pass `onError: ({ error }) => error`.
   */
  getOrThrow = (
    factories?: QGetOrThrowErrorFactories | ((qError: QError) => Error)
  ): TData => {
    if (this.error !== undefined) {
      throw typeof factories === "function"
        ? factories(this.error)
        : qErrorToException(this.error, this.#meta, factories);
    }
    return this.data as TData;
  };

  /**
   * Transforms the result into a JSON-serializable object with `data`, `error`, and `meta`.
   *
   * @example
   * ```typescript
   *  const initialSqlSpan: QMetaSqlSpan = {
   *     type: 'sql',
   *     timeMs: 15,
   *     sql: 'SELECT name FROM users',
   *     affectedRows: 10,
   *     params: [],
   *   };
   *
   *  const result = new QResult({
   *     data: [{ name: 'Seb' }],
   *     meta: new QMeta({
   *        spans: initialSqlSpan,
   *     }),
   *  });
   *  const jsonifiable = result.toJsonifiable();
   * ```
   */
  toJsonifiable = (): QResultJsonifiable<TData, TError> => {
    const json: QResultJsonifiable<TData, TError> = {
      meta: this.meta.toJSON(),
    };
    if (this.data !== undefined) {
      json.data = this.data;
    }
    if (this.error !== undefined) {
      // Error fields are non-enumerable; explicitly keep the message while
      // omitting runtime-only details and fields outside the QError shape.
      const {
        cause: _cause,
        name: _name,
        stack: _stack,
        statusCode: _statusCode,
        ...error
      } = this.error as TError & {
        name?: unknown;
        stack?: unknown;
        statusCode?: unknown;
      };
      json.error = {
        ...error,
        message: this.error.message,
      } as QErrorJsonifiable<TError>;
    }
    return json;
  };
}

type QResultOk<out TData> = {
  readonly data: TData;
  readonly error: undefined;
};

type QResultErr<out TError> = {
  readonly data: undefined;
  readonly error: TError;
};

/**
 * Result of a query, either a success holding `data` or a failure holding `error`.
 *
 * `data` holds the rows (ie: `query()` returns `QResult<Row[], QError>`) or,
 * for single row queries, the row or null (ie: `queryOne()` returns
 * `QResult<Row | null, QError>`).
 *
 * It's a discriminated union: checking `error` narrows `data`, even
 * after destructuring.
 *
 * @example
 * ```typescript
 * const { data, error, meta } = await ds.query(sql<{ id: number }>`SELECT 1 as id`);
 * if (error) {
 *   // error: QError, data: undefined
 *   return console.error(error.message);
 * }
 * // data: { id: number }[]
 * ```
 */
// The QResult type and value (constructor) share the same name, like a class
// oxlint-disable-next-line no-redeclare
export type QResult<TData, TError extends QError | undefined> = QResultImpl<
  TData,
  TError
> &
  ([NonNullable<TError>] extends [never]
    ? QResultOk<TData>
    : QResultOk<TData> | QResultErr<NonNullable<TError>>);

type QResultConstructor = new <TData, TError extends QError | undefined>(
  params: ConstructorParams<TData, TError>
) => QResult<TData, TError>;

export const QResult = QResultImpl as unknown as QResultConstructor;
