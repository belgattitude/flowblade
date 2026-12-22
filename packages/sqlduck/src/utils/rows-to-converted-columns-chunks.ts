import type { ValueMapperFn } from "../converter/create-duck-column-converters.ts";

type RowsToConvertedColumnsChunksParams<
  in out TRow extends Record<string, unknown>,
> = {
  rows: Iterable<TRow> | AsyncIterable<TRow>;
  chunkSize: number;
  /**
   * Columns to extract from each row, in the order they are yielded.
   */
  columns: readonly (keyof TRow)[];
  /**
   * Value converters by column, columns without a converter are copied as is.
   */
  converters: Partial<Record<keyof TRow, ValueMapperFn>>;
  /**
   * Compile a specialized row filler with `new Function` (unrolled columns,
   * static property access). Falls back to the generic loops when
   * compilation fails (ie: CSP forbidding eval) or columns aren't strings.
   * @default true
   */
  compile?: boolean;
  /**
   * Aborts the iteration: checked before each row, the generator then throws
   * `signal.reason` and closes `rows`. An abort while waiting for the next row
   * is only seen once that row arrives.
   */
  signal?: AbortSignal;
  /**
   * Set `requested` to `true` (ie: from a timer) to yield the current chunk
   * after the next row, even when it is not full. It is reset once the
   * chunk is yielded. Checked after each row, a single property read.
   */
  yieldRequest?: ChunkYieldRequest;
  /**
   * Called for each row of an async source, which can take its time. Not for a
   * sync one, read without waiting.
   */
  onAsyncRow?: () => void;
};

/**
 * Asks `rowsToConvertedColumnsChunks` to yield the current chunk early.
 */
export type ChunkYieldRequest = { requested: boolean };

/**
 * Fill row `r` of `cols` with the (converted) values of `row`.
 */
type FillRowFn = <TRow>(cols: unknown[][], row: TRow, r: number) => void;

/**
 * Compile a FillRowFn unrolled over the columns, ie for columns ['id', 'name']
 * with a converter on 'id':
 *
 * ```js
 * cols[0][r] = f0(row["id"]);
 * cols[1][r] = row["name"];
 * ```
 *
 * Static property names keep the property loads monomorphic and each
 * converter gets its own call site. Returns null when compilation isn't
 * possible, the caller must then use the generic path.
 */
export const compileFillRow = (
  columns: readonly PropertyKey[],
  converters: readonly (ValueMapperFn | undefined)[]
): FillRowFn | null => {
  const fnNames: string[] = [];
  const fns: ValueMapperFn[] = [];
  const lines: string[] = [];
  for (const [i, key] of columns.entries()) {
    if (typeof key !== "string") {
      return null;
    }
    // JSON.stringify produces a valid and safe js string literal
    const access = `row[${JSON.stringify(key)}]`;
    const fn = converters[i];
    if (fn === undefined) {
      lines.push(`cols[${i}][r] = ${access};`);
    } else {
      const name = `f${fns.length}`;
      fnNames.push(name);
      fns.push(fn);
      lines.push(`cols[${i}][r] = ${name}(${access});`);
    }
  }
  const body = `"use strict";\nreturn function fillRow(cols, row, r) {\n${lines.join("\n")}\n};`;
  try {
    // oxlint-disable-next-line no-new-func, typescript/no-implied-eval
    const factory = new Function(...fnNames, body) as (
      ...fns: ValueMapperFn[]
    ) => FillRowFn;
    return factory(...fns);
  } catch {
    return null;
  }
};

/**
 * Whether rows can be read synchronously (sync generators, arrays...), async
 * iterables are read with for-await.
 */
const isSyncIterable = <T>(
  rows: Iterable<T> | AsyncIterable<T>
): rows is Iterable<T> =>
  !(Symbol.asyncIterator in rows) && Symbol.iterator in rows;

/**
 * Specialized version of `rowsToColumnsChunks` for when the columns and their
 * converters are known upfront (ie: `DuckTableLoader`).
 *
 * Yields chunks as an array of column arrays, aligned with `columns`, ready to
 * be passed to `DuckDBDataChunk.setColumns()`.
 *
 * Compared to `rowsToColumnsChunks`:
 * - columns come from `columns`, not from the first row: missing keys yield
 *   `undefined`, extra keys are ignored.
 * - converters only run over the columns that have one.
 *
 * @example
 * ```typescript
 * const chunks = rowsToConvertedColumnsChunks({
 *   rows: generateRows(), // { id: 1, name: 'A' }, { id: 2, name: 'B' }, ...
 *   chunkSize: 2,
 *   columns: ['id', 'name'],
 *   converters: { id: (v: number) => BigInt(v) },
 * });
 * for await (const chunk of chunks) {
 *   console.log(chunk);
 * }
 * // [[1n, 2n], ['A', 'B']]
 * ```
 *
 * @yields {unknown[][]} Chunks of columns aligned with `columns`, each column holding up to `chunkSize` values.
 *
 * @throws {Error} when `chunkSize` isn't a positive safe integer
 * @throws {Error} when `converters` contains keys that aren't in `columns`
 * @throws {DOMException} when the `signal` is aborted (the abort reason)
 */
export async function* rowsToConvertedColumnsChunks<
  TRow extends Record<string, unknown>,
>(
  params: RowsToConvertedColumnsChunksParams<TRow>
): AsyncIterableIterator<unknown[][]> {
  const {
    rows,
    chunkSize,
    columns,
    converters,
    compile = true,
    signal,
    yieldRequest = { requested: false },
    onAsyncRow,
  } = params;
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
    throw new Error(`chunkSize must be a positive integer, got ${chunkSize}`);
  }
  signal?.throwIfAborted();
  const unknownKeys = Object.keys(converters).filter(
    (k) => !columns.includes(k as keyof TRow)
  );
  if (unknownKeys.length > 0) {
    throw new Error(
      `converters parameter contains unknown columns: ${unknownKeys.join(", ")}`
    );
  }

  // Own properties only: a column named like an Object.prototype member (ie:
  // `toString`) without a converter must not get the inherited function
  const getConverter = (column: keyof TRow): ValueMapperFn | undefined =>
    Object.hasOwn(converters, column) ? converters[column] : undefined;

  // Only the converted columns are visited when applying converters
  const converted: { index: number; fn: ValueMapperFn }[] = [];
  for (const [index, column] of columns.entries()) {
    const fn = getConverter(column);
    if (fn !== undefined) {
      converted.push({ index, fn });
    }
  }

  const fillRow = compile
    ? compileFillRow(
        columns,
        columns.map((c) => getConverter(c))
      )
    : null;

  const numColumns = columns.length;

  // Preallocated arrays filled by index, avoids growing them with push()
  function createColumns(): unknown[][] {
    // eslint-disable-next-line unicorn/no-new-array
    const cols = new Array<unknown[]>(numColumns);
    for (let i = 0; i < numColumns; i++) {
      // eslint-disable-next-line unicorn/no-new-array
      cols[i] = new Array<unknown>(chunkSize);
    }
    return cols;
  }

  // Without compilation, converters are applied per column, once per chunk,
  // so each call site stays monomorphic (see rowsToColumnsChunks).
  function toChunk(cols: unknown[][], length: number): unknown[][] {
    if (length < chunkSize) {
      for (const col of cols) {
        col.length = length;
      }
    }
    if (fillRow !== null) {
      // Already converted by fillRow
      return cols;
    }
    for (const { index, fn } of converted) {
      const target = cols[index];
      if (target === undefined) {
        continue;
      }
      for (let r = 0; r < length; r++) {
        target[r] = fn(target[r]);
      }
    }
    return cols;
  }

  let cols = createColumns();
  let rowsInChunk = 0;

  // Hot path (runs once per cell): a plain index loop writing straight into the
  // preallocated arrays measured ~8% faster on `compile: false` than iterating
  // {key, values} slot objects (no per-cell property loads, no per-chunk slots).
  const fillRowGeneric = (row: TRow, r: number): void => {
    for (let i = 0; i < numColumns; i++) {
      // `i < numColumns` guarantees both indexes exist, so the assertions are safe.
      // eslint-disable-next-line typescript/no-non-null-assertion
      cols[i]![r] = row[columns[i]!];
    }
  };

  if (isSyncIterable(rows)) {
    // Sync sources (generators, arrays) are read with for-of: for-await would
    // wrap every row in a promise (~60ns per row). Only the yields are async.
    for (const row of rows) {
      // Throwing inside for-of closes rows
      signal?.throwIfAborted();
      if (fillRow === null) {
        fillRowGeneric(row, rowsInChunk);
      } else {
        fillRow(cols, row, rowsInChunk);
      }
      rowsInChunk++;
      if (rowsInChunk >= chunkSize || yieldRequest.requested) {
        yieldRequest.requested = false;
        yield toChunk(cols, rowsInChunk);
        cols = createColumns();
        rowsInChunk = 0;
      }
    }
  } else {
    for await (const row of rows) {
      // Throwing inside for-await closes rows
      signal?.throwIfAborted();
      onAsyncRow?.();
      if (fillRow === null) {
        fillRowGeneric(row, rowsInChunk);
      } else {
        fillRow(cols, row, rowsInChunk);
      }
      rowsInChunk++;
      if (rowsInChunk >= chunkSize || yieldRequest.requested) {
        yieldRequest.requested = false;
        yield toChunk(cols, rowsInChunk);
        cols = createColumns();
        rowsInChunk = 0;
      }
    }
  }

  if (rowsInChunk > 0) {
    yield toChunk(cols, rowsInChunk);
  }
}
