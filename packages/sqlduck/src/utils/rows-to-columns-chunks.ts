import type { ValueMapperFn } from "../converter/create-duck-column-converters.ts";

type RowsToColumnsChunksParams<
  in out TRow extends object,
  out TTransformers extends Partial<Record<keyof TRow, ValueMapperFn>> =
    Partial<Record<keyof TRow, ValueMapperFn>>,
> = {
  rows: AsyncGenerator<TRow> | Generator<TRow> | AsyncIterableIterator<TRow>;
  chunkSize: number;
  transformers?: TTransformers;
  /**
   * Aborts the iteration: checked before each row, the generator then throws
   * `signal.reason` and closes `rows`. An abort while waiting for the next row
   * is only seen once that row arrives.
   */
  signal?: AbortSignal;
};

/**
 * Converts a stream of rows (row-oriented) into a stream of column-oriented chunks.
 *
 * This function processes row data incrementally using an async generator, which prevents
 * loading the entire dataset into memory. Each yielded chunk is an object where keys are
 * column names and values are arrays of up to `chunkSize` elements.
 *
 * This is particularly useful for DuckDB's Appender API or other columnar processing
 * engines that expect data in chunks of columns.
 *
 * @param params - Configuration for the transformation.
 * @param params.rows - An async or sync iterable of rows.
 * @param params.chunkSize - The maximum number of rows per yielded chunk. Must be a positive integer.
 * @param params.transformers - Optional mappers for specific columns to transform values before chunking.
 * @param params.signal - Optional AbortSignal to stop the iteration, throws `signal.reason`.
 *
 * @yields {Record<keyof TRow, unknown[]>} Chunks of column-oriented data, each column holding up to `chunkSize` values.
 * @returns An async iterator yielding chunks of column-oriented data.
 *
 * @throws {Error} when `chunkSize` isn't a positive safe integer
 * @throws {Error} when `transformers` contains keys that aren't in the first row
 * @throws {DOMException} when the `signal` is aborted (the abort reason)
 *
 * @example
 * ```typescript
 *  async function* generateRows() {
 *    yield { id: 1, name: 'A' };
 *    yield { id: 2, name: 'B' };
 *    yield { id: 3, name: 'C' };
 *  }
 *
 *  const columnChunks = rowsToColumnsChunks({
 *    rows: generateRows(),
 *    chunkSize: 2,
 *  })
 *
 * for await (const chunk of columnChunks) {
 *   console.log(chunk);
 * }
 * // Output:
 * // { id: [1, 2], name: ['A', 'B'] } // first chunk
 * // { id: [3], name: ['C'] } // second chunk
 * ```
 */
export async function* rowsToColumnsChunks<
  TRow extends object,
  TTransformers extends Partial<Record<keyof TRow, ValueMapperFn>> = Partial<
    Record<keyof TRow, ValueMapperFn>
  >,
>(
  params: RowsToColumnsChunksParams<TRow, TTransformers>
): AsyncIterableIterator<{
  [K in keyof TRow]: TTransformers[K] extends ValueMapperFn<
    infer _TIn,
    infer TOut
  >
    ? TOut[]
    : TRow[K][];
}> {
  type TReturn = {
    [K in keyof TRow]: TTransformers[K] extends ValueMapperFn<
      infer _TIn,
      infer TOut
    >
      ? TOut[]
      : TRow[K][];
  };
  const { rows, chunkSize, transformers, signal } = params;
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
    throw new Error(`chunkSize must be a positive integer, got ${chunkSize}`);
  }
  signal?.throwIfAborted();

  // Pull the first row to determine column order
  const first = await rows.next();
  if (first.done === true) {
    return;
  } // empty input → yield nothing

  const keys = Object.keys(first.value) as (keyof TRow)[];
  const numKeys = keys.length;

  // eslint-disable-next-line unicorn/no-new-array
  const mappers = new Array<ValueMapperFn | undefined>(numKeys);
  if (transformers !== undefined) {
    const transformerKeys = Object.keys(transformers);
    const unknownKeys = transformerKeys.filter(
      (k) => !keys.includes(k as keyof TRow)
    );
    if (unknownKeys.length > 0) {
      throw new Error(
        `transformers parameter contains unknown row ids: ${unknownKeys.join(", ")}`
      );
    }
    for (let i = 0; i < numKeys; i++) {
      mappers[i] = transformers[keys[i]];
    }
  }

  function createColumns() {
    const obj = {} as TReturn;
    for (let i = 0; i < numKeys; i++) {
      const k = keys[i];
      // @ts-expect-error - obj starts empty
      obj[k] = [];
    }
    return obj;
  }

  // Applies each column's mapper in-place, once per chunk, after all of the
  // chunk's raw values have been copied in. Isolating the mapper call in its
  // own per-column loop keeps each call site monomorphic — it only ever
  // invokes that column's own mapper — instead of a single shared call site
  // that cycles through every column's differently-typed mapper on every
  // row, which V8 can degrade to a slower polymorphic/megamorphic dispatch.
  const keyMappers: { key: keyof TRow; fn: ValueMapperFn }[] = [];
  for (const [i, key] of keys.entries()) {
    const fn = mappers[i];
    if (fn !== undefined) {
      keyMappers.push({ key, fn });
    }
  }

  function applyMappers(cols: TReturn) {
    for (const { key, fn } of keyMappers) {
      const target = cols[key] as unknown[];
      for (let r = 0; r < target.length; r++) {
        target[r] = fn(target[r]);
      }
    }
  }

  let columns = createColumns();
  let rowsInChunk = 0;

  for (const k of keys) {
    (columns[k] as unknown[]).push(first.value[k]);
  }
  rowsInChunk++;
  // In case chunkSize === 1 (or generally if the threshold already reached),
  // flush immediately after the first row to avoid off-by-one errors.
  if (rowsInChunk >= chunkSize) {
    applyMappers(columns);
    yield columns;
    columns = createColumns();
    rowsInChunk = 0;
  }

  // consume the rest
  for await (const row of rows) {
    // Throwing inside for-await closes rows
    signal?.throwIfAborted();
    for (const k of keys) {
      (columns[k] as unknown[]).push(row[k]);
    }
    rowsInChunk++;
    if (rowsInChunk >= chunkSize) {
      applyMappers(columns);
      yield columns;
      columns = createColumns();
      rowsInChunk = 0;
    }
  }

  if (rowsInChunk > 0) {
    applyMappers(columns);
    yield columns;
  }
}
