import { createRequire } from "node:module";

import {
  DuckDBDateValue,
  DuckDBDecimalType,
  DuckDBDecimalValue,
  DuckDBEnumType,
  DuckDBListType,
  DuckDBStructType,
  DuckDBStructValue,
  DuckDBTimestampMillisecondsValue,
  DuckDBTimestampValue,
  DuckDBTypeId,
  DuckDBUUIDValue,
  DuckDBVariantVector,
} from "@duckdb/node-api";
import type {
  DuckDBDataChunk,
  DuckDBType,
  DuckDBValue,
} from "@duckdb/node-api";

import {
  DuckValueConverter,
  isDashedUUID as importedIsDashedUUID,
  msInDay,
  parseIsoDateToMs as importedParseIsoDateToMs,
  parseTimestampStringToMs as importedParseTimestampStringToMs,
} from "../../../converter/duck-value-converter.ts";
import { getListItems as importedGetListItems } from "../../../converter/get-list-items.ts";

// Local bindings of the helpers called per item: a bundler or a module runner
// (ie: vitest) may read imports through a getter on each access
const isDashedUUID = importedIsDashedUUID;
const parseIsoDateToMs = importedParseIsoDateToMs;
const parseTimestampStringToMs = importedParseTimestampStringToMs;
const getListItems = importedGetListItems;
const MS_IN_DAY = msInDay;

/**
 * Opaque native vector handle (duckdb_vector).
 */
type RawVector = object;

/**
 * Subset of @duckdb/node-bindings used to write vectors directly.
 */
export type DuckChunkBindings = {
  sizeof_bool: number;
  data_chunk_get_vector: (chunk: object, columnIndex: number) => RawVector;
  vector_ensure_validity_writable: (vector: RawVector) => void;
  vector_assign_string_element: (
    vector: RawVector,
    index: number,
    str: string
  ) => void;
  vector_assign_string_element_len: (
    vector: RawVector,
    index: number,
    data: Uint8Array
  ) => void;
  vector_get_data: (vector: RawVector, byteCount: number) => Uint8Array;
  list_vector_get_child: (vector: RawVector) => RawVector;
  /**
   * Optional: without it, STRUCT columns are written by node-api.
   */
  struct_vector_get_child?: (vector: RawVector, index: number) => RawVector;
  list_vector_set_size: (vector: RawVector, size: number) => void;
  list_vector_reserve: (vector: RawVector, capacity: number) => void;
  copy_data_to_vector: (
    vector: RawVector,
    targetByteOffset: number,
    buffer: ArrayBufferLike,
    sourceByteOffset: number,
    sourceByteCount: number
  ) => void;
  copy_data_to_vector_validity: (
    vector: RawVector,
    targetByteOffset: number,
    buffer: ArrayBufferLike,
    sourceByteOffset: number,
    sourceByteCount: number
  ) => void;
};

const requiredBindingFns = [
  "data_chunk_get_vector",
  "vector_ensure_validity_writable",
  "vector_assign_string_element",
  "vector_assign_string_element_len",
  "vector_get_data",
  "list_vector_get_child",
  "list_vector_set_size",
  "list_vector_reserve",
  "copy_data_to_vector",
  "copy_data_to_vector_validity",
] as const;

const isLittleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * Load the bindings used by @duckdb/node-api itself, resolved from its own
 * location so native handles are shared. Returns null when not possible.
 */
export const loadDuckChunkBindings = (): DuckChunkBindings | null => {
  try {
    const req = createRequire(import.meta.resolve("@duckdb/node-api"));
    const mod = req("@duckdb/node-bindings") as Record<string, unknown> & {
      default?: Record<string, unknown>;
    };
    const bindings = mod.default ?? mod;
    for (const fn of requiredBindingFns) {
      if (typeof bindings[fn] !== "function") {
        return null;
      }
    }
    return typeof bindings.sizeof_bool === "number"
      ? (bindings as unknown as DuckChunkBindings)
      : null;
  } catch {
    return null;
  }
};

/**
 * Write the first `n` values in a raw vector, throws on invalid values.
 */
type VectorWriter = (
  vector: RawVector,
  values: readonly unknown[],
  n: number
) => void;

/**
 * Validity mask, one bit per row (1 = valid), allocated on the first null.
 * Uint32 words, which matches duckdb uint64 words on little endian.
 */
class Validity {
  #bits: Uint32Array | null = null;
  readonly #n: number;
  constructor(n: number) {
    this.#n = n;
  }
  setNull(i: number) {
    // Rounded to uint64 words, as duckdb expects
    this.#bits ??= new Uint32Array(Math.ceil(this.#n / 64) * 2).fill(
      0xff_ff_ff_ff
    );
    const bits = this.#bits;
    const word = Math.trunc(i / 32);
    // eslint-disable-next-line no-bitwise
    bits[word] = (bits[word] ?? 0) & ~(1 << (i & 31));
  }
  flush(b: DuckChunkBindings, vector: RawVector) {
    const bits = this.#bits;
    if (bits !== null) {
      b.vector_ensure_validity_writable(vector);
      b.copy_data_to_vector_validity(
        vector,
        0,
        bits.buffer,
        0,
        bits.byteLength
      );
    }
  }
}

/**
 * Check that a value is an integer within [min, max].
 *
 * @throws {TypeError} when the value isn't an integer
 * @throws {Error} when the value is out of the `label` range
 */
const checkSafeInt = (
  v: unknown,
  min: number,
  max: number,
  label: string
): number => {
  if (!Number.isInteger(v)) {
    throw new TypeError(`number is not an integer`);
  }
  if ((v as number) < min || (v as number) > max) {
    throw new Error(`number out of ${label} range`);
  }
  return v as number;
};

/**
 * Check that a bigint fits in an int64.
 *
 * @throws {Error} when the bigint is out of int64 range
 */
const checkInt64 = (v: unknown): bigint => {
  if (BigInt.asIntN(64, v as bigint) !== v) {
    throw new Error(`bigint out of int64 range`);
  }
  return v;
};

/**
 * Check that a bigint fits in an uint64.
 *
 * @throws {Error} when the bigint is out of uint64 range
 */
const checkUInt64 = (v: unknown): bigint => {
  if (BigInt.asUintN(64, v as bigint) !== v) {
    throw new Error(`bigint out of uint64 range`);
  }
  return v;
};

const copyItems = (
  b: DuckChunkBindings,
  vector: RawVector,
  items: ArrayBufferView,
  validity: Validity
) => {
  b.copy_data_to_vector(vector, 0, items.buffer, 0, items.byteLength);
  validity.flush(b, vector);
};

// Hot types get their own loop: a loop shared by several types (calling a
// per type mapper, storing in different typed arrays) turns megamorphic and
// was measured ~4x slower.

const createFloat64Writer =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new Float64Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = v as number;
      }
    }
    copyItems(b, vector, items, validity);
  };

const createFloat32Writer =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new Float32Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = v as number;
      }
    }
    copyItems(b, vector, items, validity);
  };

const createInt32Writer =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new Int32Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = checkSafeInt(v, -2_147_483_648, 2_147_483_647, "int32");
      }
    }
    copyItems(b, vector, items, validity);
  };

const createDateWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new Int32Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i] as { days: number } | null | undefined;
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = checkSafeInt(v.days, -2_147_483_648, 2_147_483_647, "int32");
      }
    }
    copyItems(b, vector, items, validity);
  };

const createBooleanWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new Uint8Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = Number(Boolean(v));
      }
    }
    copyItems(b, vector, items, validity);
  };

const createBigIntWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new BigInt64Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = checkInt64(v);
      }
    }
    copyItems(b, vector, items, validity);
  };

const createTimestampMsWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new BigInt64Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i] as { millis: bigint } | null | undefined;
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = checkInt64(v.millis);
      }
    }
    copyItems(b, vector, items, validity);
  };

const createTimestampWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new BigInt64Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i] as { micros: bigint } | null | undefined;
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = checkInt64(v.micros);
      }
    }
    copyItems(b, vector, items, validity);
  };

const createDecimal64Writer =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new BigInt64Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i] as { value: bigint } | null | undefined;
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = checkInt64(v.value);
      }
    }
    copyItems(b, vector, items, validity);
  };

const INT128_MIN = -(2n ** 127n);
const INT128_MAX = 2n ** 127n - 1n;

/**
 * Writer of UUID vectors.
 *
 * @throws {Error} when a value is out of int128 range
 */
const createUUIDWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new BigUint64Array(n * 2);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i] as { hugeint: bigint } | null | undefined;
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        const value = v.hugeint;
        // Compared to constants: no BigInt allocated, ~45% faster than
        // `BigInt.asIntN(128, value) !== value` (bun and node)
        if (value < INT128_MIN || value > INT128_MAX) {
          throw new Error(`bigint out of int128 range`);
        }
        // lower then upper uint64 (two's complement): assigning to a
        // BigUint64Array wraps modulo 2^64, no `BigInt.asUintN` needed
        items[i * 2] = value;
        // eslint-disable-next-line no-bitwise
        items[i * 2 + 1] = value >> 64n;
      }
    }
    copyItems(b, vector, items, validity);
  };

const createEnumWriter =
  (
    b: DuckChunkBindings,
    type: DuckDBEnumType,
    Ctor:
      | Uint8ArrayConstructor
      | Uint16ArrayConstructor
      | Uint32ArrayConstructor
  ): VectorWriter =>
  (vector, values, n) => {
    const items = new Ctor(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = type.indexForValue(v as string);
      }
    }
    copyItems(b, vector, items, validity);
  };

type SmallIntArrayCtor =
  | Int8ArrayConstructor
  | Uint8ArrayConstructor
  | Int16ArrayConstructor
  | Uint16ArrayConstructor
  | Uint32ArrayConstructor;

/**
 * Generic writer for the less common integer types.
 */
const createSmallIntWriter =
  (
    b: DuckChunkBindings,
    Ctor: SmallIntArrayCtor,
    min: number,
    max: number,
    label: string
  ): VectorWriter =>
  (vector, values, n) => {
    const items = new Ctor(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = checkSafeInt(v, min, max, label);
      }
    }
    copyItems(b, vector, items, validity);
  };

const createUBigIntWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const items = new BigUint64Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        items[i] = checkUInt64(v);
      }
    }
    copyItems(b, vector, items, validity);
  };

/**
 * Max byte length of a duckdb_string_t stored inline (4 bytes length + 12
 * bytes of data, 16 bytes in total, public layout of duckdb_string_t).
 */
const INLINE_STRING_MAX = 12;

/**
 * Not inlined duckdb_string_t: u32 length, 4 bytes prefix, u64 pointer.
 * Longer than the inline limit, so the heap string can't be inlined itself.
 */
const HEAP_PADDING = "x".repeat(INLINE_STRING_MAX + 1);

const TWO_POW_32 = 4_294_967_296;

/**
 * VARCHAR writer assigning every string with its own native call.
 */
const createPlainVarcharWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
      } else {
        b.vector_assign_string_element(vector, i, v as string);
      }
    }
    validity.flush(b, vector);
  };

/**
 * UTF-8 byte length of a string, -1 when it isn't well formed UTF-16 (lone
 * surrogate), faster than `isWellFormed` + `Buffer.byteLength` on short strings.
 */
const utf8Length = (str: string): number => {
  let total = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.codePointAt(i) ?? 0;
    if (c < 0x80) {
      total += 1;
    } else if (c < 0x8_00) {
      total += 2;
    } else if (c < 0x1_00_00) {
      if (c >= 0xd8_00 && c <= 0xdf_ff) {
        // Lone surrogate, a valid pair is read as one code point above
        return -1;
      }
      total += 3;
    } else {
      total += 4;
      // Second UTF-16 unit of the pair
      i++;
    }
  }
  return total;
};

/**
 * Points the entries (16 bytes duckdb_string_t) of the rows holding the
 * strings to a single heap string, assigned natively once for all of them.
 *
 * The strings are concatenated and assigned to the first row, DuckDB copies
 * them in its string heap as a contiguous block that lives as long as the
 * vector. The block address is read from the entry it wrote, then each row
 * gets `{ length, 4 bytes prefix, address + offset }`.
 *
 * @returns false when the entries can't be built (a string isn't well formed
 * UTF-16, which would encode differently once concatenated), nothing is
 * assigned then
 */
const writeHeapStrings = (
  b: DuckChunkBindings,
  vector: RawVector,
  strings: readonly string[],
  rows: readonly number[],
  bytes: Uint8Array,
  words: Uint32Array
): boolean => {
  const joined = strings.join("") + HEAP_PADDING;
  const ascii = Buffer.byteLength(joined) === joined.length;
  // Non ASCII: encoded once, the byte lengths and prefixes come from it
  let encoded: Buffer | null = null;
  let lengths: number[] | null = null;
  if (!ascii) {
    lengths = [];
    for (const str of strings) {
      const length = utf8Length(str);
      if (length < 0) {
        return false;
      }
      lengths.push(length);
    }
    encoded = Buffer.from(joined);
  }
  const first = rows[0] ?? 0;
  if (encoded === null) {
    b.vector_assign_string_element(vector, first, joined);
  } else {
    b.vector_assign_string_element_len(vector, first, encoded);
  }
  const view = b.vector_get_data(vector, (first + 1) * 16);
  const data = new DataView(view.buffer, view.byteOffset, view.byteLength);
  const base =
    data.getUint32(first * 16 + 8, true) +
    data.getUint32(first * 16 + 12, true) * TWO_POW_32;
  let offset = 0;
  for (const [j, str] of strings.entries()) {
    const row = rows[j] ?? 0;
    const entry = row * 16;
    const length = lengths === null ? str.length : (lengths[j] ?? 0);
    if (length <= INLINE_STRING_MAX) {
      // Non ASCII string of 12 bytes or less, which can't use a pointer
      for (let k = 0; k < length; k++) {
        bytes[entry + 4 + k] = encoded?.[offset + k] ?? 0;
      }
    } else {
      for (let k = 0; k < 4; k++) {
        bytes[entry + 4 + k] =
          encoded === null
            ? (str.codePointAt(k) ?? 0)
            : (encoded[offset + k] ?? 0);
      }
      const address = base + offset;
      words[row * 4 + 2] = address % TWO_POW_32;
      words[row * 4 + 3] = Math.floor(address / TWO_POW_32);
    }
    words[row * 4] = length;
    offset += length;
  }
  return true;
};

/**
 * Fast VARCHAR writer, which avoids one native call per string:
 * - strings of 12 UTF-8 bytes or less (ASCII and 2 bytes characters) are written
 *   inline in their 16 bytes duckdb_string_t, in a JS buffer copied in the
 *   vector with one native call (~10x faster on these),
 * - the other strings are concatenated, assigned natively once, and their
 *   entries point in that single heap string (see `writeHeapStrings`).
 *
 * Null rows stay zeroed in the buffer, with a validity mask.
 */
const createFastVarcharWriter =
  (b: DuckChunkBindings): VectorWriter =>
  (vector, values, n) => {
    const validity = new Validity(n);
    // Zeroed: null rows and the padding of inline strings must be 0
    const buffer = new ArrayBuffer(n * 16);
    const bytes = new Uint8Array(buffer);
    const words = new Uint32Array(buffer);
    let heapStrings: string[] | null = null;
    let heapRows: number[] | null = null;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
        continue;
      }
      const str = v as string;
      const len = str.length;
      if (len <= INLINE_STRING_MAX) {
        const offset = i * 16 + 4;
        // UTF-8 bytes written, ASCII (1 byte) and U+0080..U+07FF (2 bytes)
        // only, anything else (3+ bytes, surrogates) goes in the heap string
        let j = 0;
        let k = 0;
        for (; k < len; k++) {
          const c = str.codePointAt(k) ?? 0x80_00;
          if (c < 0x80) {
            if (j >= INLINE_STRING_MAX) {
              break;
            }
            bytes[offset + j++] = c;
          } else if (c < 0x8_00 && j + 2 <= INLINE_STRING_MAX) {
            // eslint-disable-next-line no-bitwise
            bytes[offset + j++] = 0xc0 | (c >> 6);
            // eslint-disable-next-line no-bitwise
            bytes[offset + j++] = 0x80 | (c & 0x3f);
          } else {
            break;
          }
        }
        if (k === len) {
          words[i * 4] = j;
          continue;
        }
        // Not inlinable: clear the partial write
        bytes.fill(0, offset, offset + j);
      }
      (heapStrings ??= []).push(str);
      (heapRows ??= []).push(i);
    }
    let unwritten: number[] | null = null;
    if (
      heapStrings !== null &&
      heapRows !== null &&
      !writeHeapStrings(b, vector, heapStrings, heapRows, bytes, words)
    ) {
      unwritten = heapRows;
    }
    b.copy_data_to_vector(vector, 0, buffer, 0, buffer.byteLength);
    if (unwritten !== null) {
      // After the bulk copy, which would overwrite them
      for (const i of unwritten) {
        b.vector_assign_string_element(vector, i, values[i] as string);
      }
    }
    validity.flush(b, vector);
  };

/**
 * Writer of LIST vectors, delegating the items to the child writer.
 *
 * @throws {TypeError} when a value isn't null, an array, a typed array or a DuckDBListValue
 */
const createListWriter =
  (b: DuckChunkBindings, childWriter: VectorWriter): VectorWriter =>
  (vector, values, n) => {
    // duckdb_list_entry: { offset: uint64, length: uint64 }, written as uint32
    // words (high words stay 0, a chunk child can't hold 2^32 items)
    const entries = new Uint32Array(n * 4);
    const validity = new Validity(n);
    // Items of all the lists, in row order
    const flat: unknown[] = [];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
        entries[i * 4] = total;
        continue;
      }
      const items = getListItems(v);
      if (items === null) {
        throw new TypeError(`A list value was expected`);
      }
      const len = items.length;
      entries[i * 4] = total;
      entries[i * 4 + 2] = len;
      for (let j = 0; j < len; j++) {
        flat[total + j] = items[j];
      }
      total += len;
    }
    b.list_vector_reserve(vector, total);
    b.list_vector_set_size(vector, total);
    childWriter(b.list_vector_get_child(vector), flat, total);
    b.copy_data_to_vector(vector, 0, entries.buffer, 0, entries.byteLength);
    validity.flush(b, vector);
  };

// Raw value writers: they get the values of the rows as is (not converted by
// `DuckValueConverter`) and write the common inputs (ISO strings, Dates, safe
// integers, dashed uuids) without allocating a BigInt or a DuckDB value per
// item. Any other input goes through the converter of the column type, so the
// accepted values and the errors stay the same.

/**
 * Int64 items of a vector, written as two uint32 words from a safe integer
 * (no BigInt), or from a bigint.
 */
const createInt64Items = (n: number) => {
  const buffer = new ArrayBuffer(n * 8);
  return {
    buffer,
    words: new Uint32Array(buffer),
    bigints: new BigInt64Array(buffer),
  };
};

/**
 * Write a safe integer as an int64 (little endian words): assigning to a
 * Uint32Array wraps modulo 2^32, which gives the two's complement words.
 */
const setInt64Words = (words: Uint32Array, i: number, value: number) => {
  words[i * 2] = value;
  words[i * 2 + 1] = Math.floor(value / TWO_POW_32);
};

/**
 * Epoch ms of the common timestamp inputs, NaN for the others.
 */
const fastTimestampMs = (v: unknown): number => {
  if (typeof v === "string") {
    return parseTimestampStringToMs(v);
  }
  if (v instanceof Date) {
    return v.getTime();
  }
  return typeof v === "number" && Number.isSafeInteger(v) ? v : Number.NaN;
};

/**
 * Writer of raw TIMESTAMP (`unit` 1000, microseconds) or TIMESTAMP_MS (`unit`
 * 1) values.
 */
const createRawTimestampWriter =
  (
    b: DuckChunkBindings,
    unit: 1 | 1000,
    convert: (v: unknown) => bigint | null
  ): VectorWriter =>
  (vector, values, n) => {
    const { buffer, words, bigints } = createInt64Items(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
        continue;
      }
      const value = fastTimestampMs(v) * unit;
      if (Number.isSafeInteger(value)) {
        setInt64Words(words, i, value);
      } else {
        const converted = convert(v);
        if (converted === null) {
          validity.setNull(i);
        } else {
          bigints[i] = checkInt64(converted);
        }
      }
    }
    b.copy_data_to_vector(vector, 0, buffer, 0, buffer.byteLength);
    validity.flush(b, vector);
  };

/**
 * Writer of raw DATE values.
 */
const createRawDateWriter =
  (b: DuckChunkBindings, converter: DuckValueConverter): VectorWriter =>
  (vector, values, n) => {
    const items = new Int32Array(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
        continue;
      }
      let ms = Number.NaN;
      if (typeof v === "string") {
        if (v.length >= 10 && v.length < 30) {
          ms = parseIsoDateToMs(v);
        }
      } else if (v instanceof Date) {
        ms = v.getTime();
      }
      if (Number.isFinite(ms)) {
        items[i] = Math.floor(ms / MS_IN_DAY);
      } else {
        const converted =
          v instanceof DuckDBDateValue ? v : converter.toDate(v as never);
        if (converted === null) {
          validity.setNull(i);
        } else {
          items[i] = checkSafeInt(
            converted.days,
            -2_147_483_648,
            2_147_483_647,
            "int32"
          );
        }
      }
    }
    copyItems(b, vector, items, validity);
  };

/**
 * Writer of raw BIGINT (`unsigned` false) or UBIGINT (`unsigned` true) values.
 */
const createRawBigIntWriter =
  (
    b: DuckChunkBindings,
    converter: DuckValueConverter,
    unsigned: boolean
  ): VectorWriter =>
  (vector, values, n) => {
    const { buffer, words, bigints } = createInt64Items(n);
    // Same memory, the uint64 range check needs unsigned items
    const ubigints = new BigUint64Array(buffer);
    const validity = new Validity(n);
    const min = unsigned ? 0 : Number.MIN_SAFE_INTEGER;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
        continue;
      }
      if (typeof v === "number" && Number.isSafeInteger(v) && v >= min) {
        setInt64Words(words, i, v);
        continue;
      }
      const converted =
        typeof v === "bigint" ? v : converter.toBigInt(v as never);
      if (converted === null) {
        validity.setNull(i);
      } else if (unsigned) {
        ubigints[i] = checkUInt64(converted);
      } else {
        bigints[i] = checkInt64(converted);
      }
    }
    b.copy_data_to_vector(vector, 0, buffer, 0, buffer.byteLength);
    validity.flush(b, vector);
  };

/**
 * Scaled value of a `DuckDBDecimalValue` given for a DECIMAL(width, scale)
 * column. Its digits are stored as is: at another scale they would be a
 * different number.
 *
 * @throws {TypeError} when the scale isn't the one of the column
 * @throws {RangeError} when the value doesn't fit in the width of the column
 */
const createDecimalValueReader = (width: number, scale: number) => {
  const maxScaled = 10n ** BigInt(width);
  return (v: DuckDBDecimalValue): bigint => {
    if (v.scale !== scale) {
      throw new TypeError(
        `A decimal value of scale ${v.scale} can't be stored in DECIMAL(${width},${scale}), use the scale of the column`
      );
    }
    if (v.value >= maxScaled || v.value <= -maxScaled) {
      throw new RangeError(
        `Decimal value ${v.toString()} does not fit in DECIMAL(${width},${scale})`
      );
    }
    return v.value;
  };
};

/**
 * Writer of raw DECIMAL values stored as int64 (widths 10-18).
 */
const createRawDecimal64Writer = (
  b: DuckChunkBindings,
  converter: DuckValueConverter,
  width: number,
  scale: number
): VectorWriter => {
  const scaleFactor = 10 ** scale;
  const maxScaled = 10 ** width;
  const convert = converter.createDecimalConverter(width, scale);
  const readDecimalValue = createDecimalValueReader(width, scale);
  return (vector, values, n) => {
    const { buffer, words, bigints } = createInt64Items(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
        continue;
      }
      if (typeof v === "number") {
        // Same rounding and range as createDecimalConverter
        const scaled = v * scaleFactor;
        const rounded = scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
        if (
          rounded < maxScaled &&
          rounded > -maxScaled &&
          Number.isSafeInteger(rounded)
        ) {
          setInt64Words(words, i, rounded);
          continue;
        }
      }
      const converted =
        v instanceof DuckDBDecimalValue
          ? readDecimalValue(v)
          : convert(v as never)?.value;
      if (converted === undefined) {
        validity.setNull(i);
      } else {
        bigints[i] = checkInt64(converted);
      }
    }
    b.copy_data_to_vector(vector, 0, buffer, 0, buffer.byteLength);
    validity.flush(b, vector);
  };
};

/**
 * Value of the ascii hex digits, -1 for the other ascii characters.
 */
const HEX_DIGITS = (() => {
  const digits = new Int8Array(128).fill(-1);
  const lower = "0123456789abcdef";
  const upper = lower.toUpperCase();
  for (let i = 0; i < 16; i++) {
    digits[lower.codePointAt(i) ?? 0] = i;
    digits[upper.codePointAt(i) ?? 0] = i;
  }
  return digits;
})();

/**
 * Value of `len` hex digits starting at `start`, -1 when a character isn't
 * a hex digit. Up to 8 digits, the value stays an exact uint32.
 */
const parseHex = (str: string, start: number, len: number): number => {
  let n = 0;
  for (let i = start; i < start + len; i++) {
    const c = str.codePointAt(i) ?? 128;
    const d = c < 128 ? (HEX_DIGITS[c] ?? -1) : -1;
    if (d < 0) {
      return -1;
    }
    n = n * 16 + d;
  }
  return n;
};

const TWO_POW_31 = 2_147_483_648;

/**
 * Writer of raw UUID values. A dashed uuid string is parsed in four uint32
 * words, without the BigInt of `DuckValueConverter.toUUID`.
 *
 * DuckDB stores a uuid as a hugeint: the uint128 value with its top bit
 * flipped, lower uint64 first.
 */
const createRawUUIDWriter =
  (b: DuckChunkBindings, converter: DuckValueConverter): VectorWriter =>
  (vector, values, n) => {
    const buffer = new ArrayBuffer(n * 16);
    const words = new Uint32Array(buffer);
    const items = new BigUint64Array(buffer);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
        continue;
      }
      if (typeof v === "string" && isDashedUUID(v)) {
        // xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx, from the most significant word
        const w3 = parseHex(v, 0, 8);
        const w2a = parseHex(v, 9, 4);
        const w2b = parseHex(v, 14, 4);
        const w1a = parseHex(v, 19, 4);
        const w1b = parseHex(v, 24, 4);
        const w0 = parseHex(v, 28, 8);
        if (
          w3 >= 0 &&
          w2a >= 0 &&
          w2b >= 0 &&
          w1a >= 0 &&
          w1b >= 0 &&
          w0 >= 0
        ) {
          words[i * 4] = w0;
          words[i * 4 + 1] = w1a * 65_536 + w1b;
          words[i * 4 + 2] = w2a * 65_536 + w2b;
          words[i * 4 + 3] =
            w3 >= TWO_POW_31 ? w3 - TWO_POW_31 : w3 + TWO_POW_31;
          continue;
        }
      }
      const converted =
        v instanceof DuckDBUUIDValue ? v : converter.toUUID(v as never);
      if (converted === null) {
        validity.setNull(i);
      } else {
        const value = converted.hugeint;
        if (value < INT128_MIN || value > INT128_MAX) {
          throw new Error(`bigint out of int128 range`);
        }
        items[i * 2] = value;
        // eslint-disable-next-line no-bitwise
        items[i * 2 + 1] = value >> 64n;
      }
    }
    b.copy_data_to_vector(vector, 0, buffer, 0, buffer.byteLength);
    validity.flush(b, vector);
  };

/**
 * Writer of raw ENUM values.
 */
const createRawEnumWriter =
  (
    b: DuckChunkBindings,
    converter: DuckValueConverter,
    type: DuckDBEnumType,
    Ctor:
      | Uint8ArrayConstructor
      | Uint16ArrayConstructor
      | Uint32ArrayConstructor
  ): VectorWriter =>
  (vector, values, n) => {
    const items = new Ctor(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      const str =
        typeof v === "string" ? v : converter.toStringEnum(v as never);
      if (str === null) {
        validity.setNull(i);
      } else {
        items[i] = type.indexForValue(str);
      }
    }
    copyItems(b, vector, items, validity);
  };

const UINT128_MAX = 2n ** 128n - 1n;
const UINT32_MAX = 4_294_967_295;

/**
 * Writer of 128 bits integer vectors: HUGEINT, UHUGEINT and DECIMAL widths
 * 19-38. `toValue` gives a safe integer, written without a BigInt, or a
 * bigint, null for a null value.
 *
 * @throws {Error} when a value is out of the `label` range
 */
const createInt128Writer =
  (
    b: DuckChunkBindings,
    toValue: (v: unknown) => number | bigint | null,
    min: bigint,
    max: bigint,
    label: string
  ): VectorWriter =>
  (vector, values, n) => {
    const buffer = new ArrayBuffer(n * 16);
    const words = new Uint32Array(buffer);
    const items = new BigUint64Array(buffer);
    const validity = new Validity(n);
    const unsigned = min === 0n;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      const value = v === null || v === undefined ? null : toValue(v);
      if (value === null) {
        validity.setNull(i);
      } else if (typeof value === "number") {
        if (unsigned && value < 0) {
          throw new Error(`number out of ${label} range`);
        }
        // Two's complement words, lower first: assigning to a Uint32Array
        // wraps modulo 2^32
        const upper = value < 0 ? UINT32_MAX : 0;
        words[i * 4] = value;
        words[i * 4 + 1] = Math.floor(value / TWO_POW_32);
        words[i * 4 + 2] = upper;
        words[i * 4 + 3] = upper;
      } else {
        if (value < min || value > max) {
          throw new Error(`bigint out of ${label} range`);
        }
        // Assigning to a BigUint64Array wraps modulo 2^64
        items[i * 2] = value;
        // eslint-disable-next-line no-bitwise
        items[i * 2 + 1] = value >> 64n;
      }
    }
    copyItems(b, vector, items, validity);
  };

/**
 * Value of a HUGEINT or UHUGEINT: a safe integer or a bigint as is, the other
 * raw values through `DuckValueConverter.toBigInt` (`converter` null: values
 * converted by the loader).
 *
 * @throws {TypeError} when the value isn't an integer (the converter error with a converter)
 */
const createHugeIntValue =
  (converter: DuckValueConverter | null) =>
  (v: unknown): number | bigint | null => {
    if (
      typeof v === "bigint" ||
      (typeof v === "number" && Number.isSafeInteger(v))
    ) {
      return v;
    }
    if (converter === null) {
      throw new TypeError(`A bigint value was expected`);
    }
    return converter.toBigInt(v as never);
  };

/**
 * Scaled value of a DECIMAL: a number is rounded like
 * `createDecimalConverter` does and returned as a safe integer when it fits,
 * the other values give the bigint of their `DuckDBDecimalValue` (`converter`
 * null: values converted by the loader).
 *
 * @throws {RangeError} when a value doesn't fit in DECIMAL(width, scale)
 * @throws {TypeError} when the value isn't a decimal, or a raw `DuckDBDecimalValue` has another scale
 */
const createDecimalValue = (
  converter: DuckValueConverter | null,
  width: number,
  scale: number
) => {
  const scaleFactor = 10 ** scale;
  const maxScaled = 10 ** width;
  const convert = converter?.createDecimalConverter(width, scale) ?? null;
  const readDecimalValue = createDecimalValueReader(width, scale);
  return (v: unknown): number | bigint | null => {
    if (v instanceof DuckDBDecimalValue) {
      return convert === null ? v.value : readDecimalValue(v);
    }
    if (convert === null) {
      if (typeof v === "object" && v !== null && "value" in v) {
        return (v as { value: bigint }).value;
      }
      throw new TypeError(`A decimal value was expected`);
    }
    if (typeof v === "number") {
      const scaled = v * scaleFactor;
      const rounded = scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
      if (
        rounded < maxScaled &&
        rounded > -maxScaled &&
        Number.isSafeInteger(rounded)
      ) {
        return rounded;
      }
    }
    // Throws the converter errors for the invalid values
    return convert(v as never)?.value ?? null;
  };
};

/**
 * Writer of DECIMAL vectors stored as int16 (widths 1-4) or int32 (widths
 * 5-9).
 *
 * @throws {Error} when a scaled value is out of the storage range
 */
const createSmallDecimalWriter =
  (
    b: DuckChunkBindings,
    Ctor: Int16ArrayConstructor | Int32ArrayConstructor,
    min: number,
    max: number,
    label: string,
    toValue: (v: unknown) => number | bigint | null
  ): VectorWriter =>
  (vector, values, n) => {
    const items = new Ctor(n);
    const validity = new Validity(n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      const value = v === null || v === undefined ? null : toValue(v);
      if (value === null) {
        validity.setNull(i);
      } else {
        items[i] = checkSafeInt(Number(value), min, max, label);
      }
    }
    copyItems(b, vector, items, validity);
  };

/**
 * The node-api vector of a raw vector, null when node-api doesn't provide it.
 */
type NodeApiVectorFactory = (
  vector: RawVector,
  itemCount: number
) => {
  setItem: (index: number, value: DuckDBValue) => void;
  flush: () => void;
};

/**
 * node-api's own VARIANT vector, used for one vector (ie: a struct field):
 * it encodes the variant layout. `fromRawVector` is the factory node-api
 * uses internally, it isn't public.
 */
const getVariantVectorFactory = (): NodeApiVectorFactory | null => {
  const fromRawVector: unknown = Reflect.get(
    DuckDBVariantVector,
    "fromRawVector"
  );
  if (typeof fromRawVector !== "function") {
    return null;
  }
  return (vector, itemCount) =>
    Reflect.apply(fromRawVector, DuckDBVariantVector, [
      vector,
      itemCount,
    ]) as ReturnType<NodeApiVectorFactory>;
};

/**
 * Writer of VARIANT vectors, through node-api's variant vector. Raw values
 * are converted with `DuckValueConverter.toVariant`.
 */
const createVariantWriter =
  (
    createVector: NodeApiVectorFactory,
    converter: DuckValueConverter | null
  ): VectorWriter =>
  (vector, values, n) => {
    const nodeApiVector = createVector(vector, n);
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        nodeApiVector.setItem(i, null);
      } else if (converter === null) {
        nodeApiVector.setItem(i, v as DuckDBValue);
      } else {
        nodeApiVector.setItem(i, converter.toVariant(v));
      }
    }
    nodeApiVector.flush();
  };

/**
 * Writer of STRUCT vectors: the values of each field (a missing field is
 * null) are written in the child vector of the field by the writer of its
 * type. Accepts plain objects and `DuckDBStructValue`s, like
 * `DuckValueConverter.createStructConverter`.
 *
 * @throws {TypeError} when a value isn't an object, null or undefined (the error of `createStructConverter`)
 */
const createStructWriter = (
  b: DuckChunkBindings,
  getChild: (vector: RawVector, index: number) => RawVector,
  fieldNames: readonly string[],
  fieldWriters: readonly VectorWriter[]
): VectorWriter => {
  const specs = fieldNames.map((name, index) => {
    return { name, index, writer: fieldWriters[index] };
  });
  // Throws the converter error for the values that aren't structs
  const rejectValue = new DuckValueConverter().createStructConverter(
    fieldNames,
    fieldNames.map(() => false)
  );
  return (vector, values, n) => {
    const validity = new Validity(n);
    // The values of each field, a null struct leaves its fields null
    const fields = specs.map((spec) => {
      // eslint-disable-next-line unicorn/no-new-array
      return { ...spec, values: new Array<unknown>(n).fill(null) };
    });
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v === null || v === undefined) {
        validity.setNull(i);
        continue;
      }
      let record: Record<string, unknown>;
      if (v instanceof DuckDBStructValue) {
        record = v.entries;
      } else if (typeof v === "object" && !Array.isArray(v)) {
        record = v as Record<string, unknown>;
      } else {
        rejectValue(v);
        throw new TypeError(`A struct value was expected`);
      }
      for (const field of fields) {
        // Own properties only, an inherited `constructor` isn't a field value
        if (Object.hasOwn(record, field.name)) {
          field.values[i] = record[field.name];
        }
      }
    }
    for (const field of fields) {
      field.writer?.(getChild(vector, field.index), field.values, n);
    }
    validity.flush(b, vector);
  };
};

/**
 * Returns a writer for the duck type, or null when node-api must be used.
 */
const createVectorWriter = (
  b: DuckChunkBindings,
  type: DuckDBType,
  fastStrings = true,
  rawConverter: DuckValueConverter | null = null
): VectorWriter | null => {
  const raw = rawConverter;
  switch (type.typeId) {
    case DuckDBTypeId.BOOLEAN: {
      return b.sizeof_bool === 1 ? createBooleanWriter(b) : null;
    }
    case DuckDBTypeId.TINYINT: {
      return createSmallIntWriter(b, Int8Array, -128, 127, "int8");
    }
    case DuckDBTypeId.UTINYINT: {
      return createSmallIntWriter(b, Uint8Array, 0, 255, "uint8");
    }
    case DuckDBTypeId.SMALLINT: {
      return createSmallIntWriter(b, Int16Array, -32_768, 32_767, "int16");
    }
    case DuckDBTypeId.USMALLINT: {
      return createSmallIntWriter(b, Uint16Array, 0, 65_535, "uint16");
    }
    case DuckDBTypeId.INTEGER: {
      return createInt32Writer(b);
    }
    case DuckDBTypeId.UINTEGER: {
      return createSmallIntWriter(b, Uint32Array, 0, 4_294_967_295, "uint32");
    }
    case DuckDBTypeId.FLOAT: {
      return createFloat32Writer(b);
    }
    case DuckDBTypeId.DOUBLE: {
      return createFloat64Writer(b);
    }
    case DuckDBTypeId.DATE: {
      return raw === null ? createDateWriter(b) : createRawDateWriter(b, raw);
    }
    case DuckDBTypeId.BIGINT: {
      return raw === null
        ? createBigIntWriter(b)
        : createRawBigIntWriter(b, raw, false);
    }
    case DuckDBTypeId.UBIGINT: {
      return raw === null
        ? createUBigIntWriter(b)
        : createRawBigIntWriter(b, raw, true);
    }
    case DuckDBTypeId.TIMESTAMP: {
      return raw === null
        ? createTimestampWriter(b)
        : createRawTimestampWriter(b, 1000, (v) =>
            v instanceof DuckDBTimestampValue
              ? v.micros
              : (raw.toTimestamp(v as never)?.micros ?? null)
          );
    }
    case DuckDBTypeId.TIMESTAMP_MS: {
      return raw === null
        ? createTimestampMsWriter(b)
        : createRawTimestampWriter(b, 1, (v) =>
            v instanceof DuckDBTimestampMillisecondsValue
              ? v.millis
              : (raw.toTimestampMs(v as never)?.millis ?? null)
          );
    }
    case DuckDBTypeId.DECIMAL: {
      if (!(type instanceof DuckDBDecimalType)) {
        return null;
      }
      const { width, scale } = type;
      // Stored as int16 (widths 1-4), int32 (5-9), int64 (10-18) or int128
      if (width <= 4) {
        return createSmallDecimalWriter(
          b,
          Int16Array,
          -32_768,
          32_767,
          "int16",
          createDecimalValue(raw, width, scale)
        );
      }
      if (width <= 9) {
        return createSmallDecimalWriter(
          b,
          Int32Array,
          -2_147_483_648,
          2_147_483_647,
          "int32",
          createDecimalValue(raw, width, scale)
        );
      }
      if (width <= 18) {
        return raw === null
          ? createDecimal64Writer(b)
          : createRawDecimal64Writer(b, raw, width, scale);
      }
      return createInt128Writer(
        b,
        createDecimalValue(raw, width, scale),
        INT128_MIN,
        INT128_MAX,
        "int128"
      );
    }
    case DuckDBTypeId.HUGEINT: {
      return createInt128Writer(
        b,
        createHugeIntValue(raw),
        INT128_MIN,
        INT128_MAX,
        "int128"
      );
    }
    case DuckDBTypeId.UHUGEINT: {
      return createInt128Writer(
        b,
        createHugeIntValue(raw),
        0n,
        UINT128_MAX,
        "uint128"
      );
    }
    case DuckDBTypeId.VARIANT: {
      const createVector = getVariantVectorFactory();
      return createVector === null
        ? null
        : createVariantWriter(createVector, raw);
    }
    case DuckDBTypeId.UUID: {
      return raw === null ? createUUIDWriter(b) : createRawUUIDWriter(b, raw);
    }
    case DuckDBTypeId.ENUM: {
      if (!(type instanceof DuckDBEnumType)) {
        return null;
      }
      const { internalTypeId } = type;
      let Ctor:
        | Uint8ArrayConstructor
        | Uint16ArrayConstructor
        | Uint32ArrayConstructor;
      if (internalTypeId === DuckDBTypeId.UTINYINT) {
        Ctor = Uint8Array;
      } else if (internalTypeId === DuckDBTypeId.USMALLINT) {
        Ctor = Uint16Array;
      } else if (internalTypeId === DuckDBTypeId.UINTEGER) {
        Ctor = Uint32Array;
      } else {
        return null;
      }
      return raw === null
        ? createEnumWriter(b, type, Ctor)
        : createRawEnumWriter(b, raw, type, Ctor);
    }
    case DuckDBTypeId.VARCHAR: {
      return fastStrings
        ? createFastVarcharWriter(b)
        : createPlainVarcharWriter(b);
    }
    case DuckDBTypeId.LIST: {
      if (!(type instanceof DuckDBListType)) {
        return null;
      }
      const childWriter = createVectorWriter(
        b,
        type.valueType,
        fastStrings,
        raw
      );
      return childWriter === null ? null : createListWriter(b, childWriter);
    }
    case DuckDBTypeId.STRUCT: {
      const getChild = b.struct_vector_get_child;
      if (!(type instanceof DuckDBStructType) || getChild === undefined) {
        return null;
      }
      const fieldWriters: VectorWriter[] = [];
      for (const entryType of type.entryTypes) {
        const fieldWriter = createVectorWriter(b, entryType, fastStrings, raw);
        // A field without a native writer: the whole struct uses node-api
        if (fieldWriter === null) {
          return null;
        }
        fieldWriters.push(fieldWriter);
      }
      return createStructWriter(b, getChild, type.entryNames, fieldWriters);
    }
    // Not written natively, listed explicitly so a new DuckDB type id is caught
    // by the switch-exhaustiveness-check lint rule
    case DuckDBTypeId.TIME:
    case DuckDBTypeId.INTERVAL:
    case DuckDBTypeId.BLOB:
    case DuckDBTypeId.TIMESTAMP_S:
    case DuckDBTypeId.TIMESTAMP_NS:
    case DuckDBTypeId.MAP:
    case DuckDBTypeId.ARRAY:
    case DuckDBTypeId.UNION:
    case DuckDBTypeId.BIT:
    case DuckDBTypeId.TIME_TZ:
    case DuckDBTypeId.TIMESTAMP_TZ:
    case DuckDBTypeId.ANY:
    case DuckDBTypeId.BIGNUM:
    case DuckDBTypeId.SQLNULL:
    case DuckDBTypeId.STRING_LITERAL:
    case DuckDBTypeId.INTEGER_LITERAL:
    case DuckDBTypeId.TIME_NS:
    case DuckDBTypeId.GEOMETRY:
    case DuckDBTypeId.TIMESTAMP_TZ_NS: {
      return null;
    }
    // Runtime safety for type ids unknown to the installed typings
    default: {
      return null;
    }
  }
};

let defaultBindings: DuckChunkBindings | null | undefined;

/**
 * The bindings of @duckdb/node-api, null when they can't be loaded or on big
 * endian platforms. Resolved once.
 */
const getDefaultBindings = (): DuckChunkBindings | null => {
  defaultBindings ??= isLittleEndian ? loadDuckChunkBindings() : null;
  return defaultBindings;
};

export type DataChunkWriterOptions = {
  /**
   * Native bindings used to write the vectors, `null` to write every column
   * with node-api.
   * @default the bindings of `@duckdb/node-api`, `null` when they can't be loaded
   */
  bindings?: DuckChunkBindings | null;
  /**
   * Names of the columns (in the order of the types), quoted in the error of an
   * invalid value (ie: `Column 'age' - number out of int32 range`).
   */
  columnNames?: readonly string[];
  /**
   * Write VARCHAR columns without one native call per string: strings of up to
   * 12 UTF-8 bytes (ASCII and 2 bytes characters) are written inline in the
   * vector, the others point in one heap string assigned once per chunk. Up to
   * ~10x faster on short strings, 2-3x on long ones (ie: barcodes). Relies on
   * the `duckdb_string_t` memory layout.
   * @default true
   */
  fastStrings?: boolean;
  /**
   * The values of the columns written natively are the values of the rows as
   * is, not converted to DuckDB values (`DuckValueConverter`): the writer
   * converts them itself, without allocating a BigInt or a DuckDB value per
   * item for the common inputs (ISO strings, Dates, safe integers, dashed
   * uuids). The columns written by node-api must still be converted, see
   * `getNativeWriterColumns`.
   * @default false
   */
  rawValues?: boolean;
};

/**
 * For each type, whether `createDataChunkWriter` writes it directly in the
 * native vectors (true) or lets node-api write it (false).
 *
 * @example
 * ```typescript
 * getNativeWriterColumns([INTEGER, HUGEINT]); // [true, false]
 * ```
 */
export const getNativeWriterColumns = (
  types: readonly DuckDBType[],
  options?: Pick<DataChunkWriterOptions, "bindings">
): boolean[] => {
  const { bindings = getDefaultBindings() } = options ?? {};
  return bindings === null
    ? types.map(() => false)
    : types.map((t) => createVectorWriter(bindings, t) !== null);
};

export type DataChunkWriter = (
  chunk: DuckDBDataChunk,
  columns: readonly unknown[][]
) => void;

/**
 * Prefix the message of an error thrown while writing a column with its name.
 */
const withColumnContext = (
  error: unknown,
  index: number,
  columnNames: readonly string[] | undefined
): unknown => {
  const name = columnNames?.[index];
  const label = name === undefined ? `Column #${index}` : `Column '${name}'`;
  if (error instanceof Error) {
    // Keeps the class and the stack of the original error
    error.message = `${label} - ${error.message}`;
    return error;
  }
  return new Error(`${label} - ${String(error)}`, { cause: error });
};

/**
 * Create a function filling a DuckDBDataChunk from column arrays, the same
 * way `chunk.setColumns(columns)` does, but writing supported types directly
 * in the native vectors (typed arrays and bulk copies) instead of going
 * through node-api per item vectors. Unsupported types, or every column when
 * the bindings can't be loaded (or `bindings` is null), use node-api.
 *
 * The error of an invalid value is prefixed with the name of its column when
 * `columnNames` is provided.
 *
 * @throws {Error} when the returned writer gets a number of columns different from `types`
 * @throws {Error} when the returned writer gets a column whose number of values differs from the chunk row count
 * @throws {Error} when a value is invalid for its column type, prefixed with the column name
 */
export const createDataChunkWriter = (
  types: readonly DuckDBType[],
  options?: DataChunkWriterOptions
): DataChunkWriter => {
  const {
    bindings = getDefaultBindings(),
    columnNames,
    fastStrings = true,
    rawValues = false,
  } = options ?? {};
  const rawConverter = rawValues ? new DuckValueConverter() : null;
  const writers = types.map((t) =>
    bindings === null
      ? null
      : createVectorWriter(bindings, t, fastStrings, rawConverter)
  );
  const numColumns = types.length;
  return (chunk, columns) => {
    if (columns.length !== numColumns) {
      throw new Error(`Expected ${numColumns} columns, got ${columns.length}`);
    }
    const n = columns[0]?.length ?? 0;
    chunk.rowCount = n;
    for (let i = 0; i < numColumns; i++) {
      const values = columns[i] ?? [];
      if (values.length !== n) {
        throw new Error(`number of values must equal chunk row count`);
      }
      const writer = writers[i];
      try {
        if (writer === null || writer === undefined || bindings === null) {
          chunk.setColumnValues(i, values as DuckDBValue[]);
        } else {
          writer(bindings.data_chunk_get_vector(chunk.chunk, i), values, n);
        }
      } catch (error) {
        throw withColumnContext(error, i, columnNames);
      }
    }
  };
};
