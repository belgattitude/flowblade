import {
  type QColumnJsType,
  type QColumnKind,
  type QColumnType,
  type QRepresentations,
  getColumnJsType,
  withRepresentations,
} from "./q-column-type";

/** Presentation hints for a column, such as a data-grid header or width. */
export interface QColumnDisplay {
  /** Human readable name, ie: the header of the column in a grid. */
  label?: string;
  description?: string;
  /** Consumers default to true. */
  sortable?: boolean;
  /** Consumers default to true. */
  filterable?: boolean;
  /** Whether the column is hidden by default. */
  hidden?: boolean;
  /** Width hints in pixels. */
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  align?: "left" | "right" | "center";
}

/**
 * A column of a `QColumnModel`: what the datasource knows about it (`type`,
 * `nullable`, `source`) and what the application wants to show of it (`display`).
 */
export interface QColumn {
  /**
   * Stable key of the column: the field name in the result rows.
   */
  id: string;
  /**
   * Name of the column in the database, defaults to the `id`.
   */
  name?: string;
  type: QColumnType;
  /**
   * Whether the values can be null. Unset when not known: most databases
   * don't report it for a query.
   */
  nullable?: boolean;
  /**
   * Presentation hints for renderers, kept separate from the column's
   * structural properties.
   */
  display?: QColumnDisplay;
  /**
   * What the datasource reported, ie: the SQL type as a string and the
   * driver type id.
   */
  source?: { sqlType: string; typeId?: number };
  /**
   * Free metadata for the consumers (ie: renderer or ag-grid hints).
   */
  meta?: Readonly<Record<string, unknown>>;
}

/**
 * A type with all its properties readonly, recursively (functions are kept).
 */
export type QDeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer U)[]
    ? readonly QDeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: QDeepReadonly<T[K]> }
      : T;

/**
 * A column as exposed by a `QColumnModel`: deeply readonly, as it is frozen at
 * runtime (its `type`, `source` and `display` can't be modified either).
 */
export type QReadonlyColumn = QDeepReadonly<QColumn>;

/**
 * Shorthand type names for column kinds without required type-specific data.
 */
export type QColumnTypeShorthand = Exclude<
  QColumnKind,
  "array" | "decimal" | "enum" | "map" | "object" | "union"
>;

/** A column definition accepted by `QColumnModel.from()`. */
export type QColumnDefinition = Omit<QColumn, "type"> & {
  type: QColumnType | QColumnTypeShorthand;
};

const snapshot = <T>(
  value: T,
  seen = new WeakMap<object, object>(),
  copyInstances = false
): T => {
  if (value === null || typeof value !== "object") {
    return value;
  }

  const previous = seen.get(value);
  if (previous !== undefined) {
    return previous as T;
  }

  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const item of value) {
      copy.push(snapshot(item, seen, copyInstances));
    }
    return Object.freeze(copy) as T;
  }

  const prototype = Reflect.getPrototypeOf(value);
  if (!copyInstances && prototype !== Object.prototype && prototype !== null) {
    return value;
  }

  const copy = Object.create(
    prototype === Object.prototype || prototype === null
      ? prototype
      : Object.prototype
  ) as Record<PropertyKey, unknown>;
  seen.set(value, copy);
  const properties = new Map<PropertyKey, unknown>();
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (descriptor?.enumerable === true || copyInstances) {
      properties.set(key, Reflect.get(value, key));
    }
  }
  if (copyInstances) {
    let parent = prototype;
    while (parent !== null && parent !== Object.prototype) {
      for (const key of Reflect.ownKeys(parent)) {
        const descriptor = Reflect.getOwnPropertyDescriptor(parent, key);
        if (
          key !== "constructor" &&
          !properties.has(key) &&
          (descriptor?.get !== undefined || descriptor?.set !== undefined)
        ) {
          properties.set(key, Reflect.get(value, key));
        }
      }
      parent = Reflect.getPrototypeOf(parent);
    }
  }
  for (const [key, nested] of properties) {
    Object.defineProperty(copy, key, {
      value: snapshot(nested, seen, copyInstances),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return Object.freeze(copy) as T;
};

/**
 * A plain copy of the declared properties of a column, read through the
 * getters too, so a class instance is a valid column.
 */
const copyColumn = (column: QColumn): QColumn => {
  const { id, name, type, nullable, display, source, meta } = column;
  return {
    id,
    ...(name === undefined ? {} : { name }),
    type,
    ...(nullable === undefined ? {} : { nullable }),
    ...(display === undefined ? {} : { display }),
    ...(source === undefined ? {} : { source }),
    ...(meta === undefined ? {} : { meta }),
  };
};

/**
 * The properties of a column that can be overridden with `QColumnModel.with()`.
 */
export type QColumnPatch = Partial<Omit<QColumn, "id" | "display">> & {
  /** Merge with existing display hints; set to undefined to clear them. */
  display?: Partial<QColumnDisplay> | undefined;
};

/**
 * An immutable, ordered list of columns describing the result of a query,
 * shared by the consumers (a data grid, a schema validation, an export...).
 *
 * A datasource builds it from the columns of a query (ie: `source-duckdb`
 * `getColumnModel()`), the application then adds what is specific to its
 * presentation with `with()`.
 *
 * @example
 * ```typescript
 * const model = QColumnModel.from([
 *   { id: "id", type: { kind: "number", integer: true } },
 *   { id: "name", type: "string" },
 *   { id: "price", type: { kind: "decimal", precision: 10, scale: 2 } },
 * ])
 *   .with({
 *     id: { display: { hidden: true } },
 *     name: { display: { label: "Product name" } },
 *     price: { display: { label: "Price (EUR)", align: "right" } },
 *   });
 *
 * model.getColumn("name")?.display?.label; // "Product name"
 * model.getJsType("id"); // "number"
 * model.pick(["name"]).ids(); // ["name"]
 * model.omit(["id"]).ids(); // ["name", "price"]
 *
 * // Adapt the shared model to the column-definition shape expected by a grid.
 * const gridColumns = model.columns.map((column) => ({
 *   field: column.id,
 *   headerName: column.display?.label ?? column.id,
 *   hide: column.display?.hidden,
 *   width: column.display?.width,
 * }));
 * ```
 */
export class QColumnModel {
  readonly #columns: readonly QReadonlyColumn[];
  readonly #byId: ReadonlyMap<string, QReadonlyColumn>;

  /**
   * @throws {Error} when a column id is duplicated
   */
  constructor(params?: { columns?: readonly QColumn[] }) {
    const { columns = [] } = params ?? {};
    const byId = new Map<string, QReadonlyColumn>();
    for (const column of columns) {
      if (byId.has(column.id)) {
        throw new Error(`Duplicate column id: ${column.id}`);
      }
      const copied = copyColumn(column);
      const type = snapshot(copied.type, new WeakMap(), true);
      byId.set(column.id, snapshot<QReadonlyColumn>({ ...copied, type }));
    }
    this.#byId = byId;
    this.#columns = Object.freeze([...byId.values()]);
  }

  /**
   * Create a model from an ordered list of column definitions. Use a string
   * type for common kinds, and a `QColumnType` object when it needs details.
   *
   * @throws {Error} when a column id is duplicated
   *
   * @example
   * ```typescript
   * const model = QColumnModel.from([
   *   { id: "id", type: "number" },
   *   { id: "name", type: "string", nullable: true },
   *   { id: "price", type: { kind: "decimal", precision: 10, scale: 2 } },
   * ]);
   * model.ids(); // ["id", "name", "price"]
   * ```
   */
  static from = (columns: readonly QColumnDefinition[]): QColumnModel =>
    new QColumnModel({
      columns: columns.map((column) => {
        const { id, name, type, nullable, display, source, meta } = column;
        return {
          id,
          ...(name === undefined ? {} : { name }),
          type: typeof type === "string" ? { kind: type } : type,
          ...(nullable === undefined ? {} : { nullable }),
          ...(display === undefined ? {} : { display }),
          ...(source === undefined ? {} : { source }),
          ...(meta === undefined ? {} : { meta }),
        };
      }),
    });

  /**
   * The columns, in order.
   *
   * Plain objects and arrays in a column (including `type`, `source`, and
   * `meta`) are copied and frozen. Opaque values in `meta` are retained by
   * reference and should be treated as immutable.
   */
  get columns(): readonly QReadonlyColumn[] {
    return this.#columns;
  }

  /**
   * The number of columns.
   */
  get size(): number {
    return this.#columns.length;
  }

  /**
   * The ids of the columns, in order.
   */
  ids = (): string[] => this.#columns.map((column) => column.id);

  hasColumn = (id: string): boolean => this.#byId.has(id);

  /**
   * The column, or null when there is none with this id.
   */
  getColumn = (id: string): QReadonlyColumn | null =>
    this.#byId.get(id) ?? null;

  /**
   * The JavaScript type of the values of a column, or null when there is no
   * such column.
   */
  getJsType = (id: string): QColumnJsType | null => {
    const column = this.#byId.get(id);
    return column === undefined ? null : getColumnJsType(column.type);
  };

  /**
   * A model with only the columns (in the order of `ids`).
   *
   * @throws {Error} when a column doesn't exist
   *
   * @example
   * ```typescript
   * const visibleModel = model.pick(["name", "price"]);
   * visibleModel.ids(); // ["name", "price"]
   * ```
   */
  pick = (ids: readonly string[]): QColumnModel =>
    new QColumnModel({
      columns: ids.map((id) => this.#getOrThrow(id)),
    });

  /**
   * A model without the columns.
   *
   * @throws {Error} when a column doesn't exist
   *
   * @example
   * ```typescript
   * const exportModel = model.omit(["id"]);
   * exportModel.ids(); // all columns except "id", in their original order
   * ```
   */
  omit = (ids: readonly string[]): QColumnModel => {
    for (const id of ids) {
      this.#getOrThrow(id);
    }
    const omitted = new Set(ids);
    return new QColumnModel({
      columns: this.#columns.filter((column) => !omitted.has(column.id)),
    });
  };

  /**
   * A model with properties of columns overridden (the `id` can't change).
   * Display patches merge with existing display hints; pass `display:
   * undefined` to clear them.
   *
   * @throws {Error} when a column doesn't exist
   *
   * @example
   * ```typescript
   * const displayModel = model.with({
   *   price: { display: { label: "Price (EUR)", align: "right" } },
   * });
   * // The original model is unchanged; displayModel contains the override.
   * ```
   */
  with = (patches: Readonly<Record<string, QColumnPatch>>): QColumnModel => {
    for (const id of Object.keys(patches)) {
      this.#getOrThrow(id);
    }
    return new QColumnModel({
      columns: this.#columns.map((column) => {
        const patch = patches[column.id];
        if (patch === undefined) {
          return column;
        }
        const { display, ...columnPatch } = patch;
        // the id can't change, even for a patch typed loosely
        const nextColumn = { ...column, ...columnPatch, id: column.id };
        if (Object.hasOwn(patch, "display")) {
          if (display === undefined) {
            delete nextColumn.display;
          } else {
            nextColumn.display = { ...column.display, ...display };
          }
        }
        return nextColumn;
      }),
    });
  };

  /**
   * A model where the representation of the values (`as`, `format`) of the
   * columns is replaced, nested types included: use it when the values are
   * not delivered as the datasource does (ie: after mapping the datetime
   * strings to `Date`).
   *
   * @example
   * ```typescript
   * const dateModel = model.withRepresentations({ datetime: "date" });
   * // Convert the corresponding row values to Date separately; this only
   * // describes their representation in the model.
   * ```
   */
  withRepresentations = (representations: QRepresentations): QColumnModel =>
    new QColumnModel({
      columns: this.#columns.map((column) => {
        return {
          ...column,
          type: withRepresentations(column.type, representations),
        };
      }),
    });

  *[Symbol.iterator](): IterableIterator<QReadonlyColumn> {
    yield* this.#columns;
  }

  /**
   * The list of columns. It is JSON serializable when all metadata values are
   * JSON-safe (no cycles, `BigInt`, or unsupported opaque values).
   */
  toJSON = (): readonly QReadonlyColumn[] => this.#columns;

  #getOrThrow(id: string): QReadonlyColumn {
    const column = this.#byId.get(id);
    if (column === undefined) {
      throw new Error(`Unknown column id: ${id}`);
    }
    return column;
  }
}
