import {
  type QColumnJsType,
  type QColumnType,
  type QRepresentations,
  getColumnJsType,
  withRepresentations,
} from "./q-column-type";

/**
 * A column of a `QColumnModel`: what the datasource knows about it (`type`,
 * `nullable`, `source`) and what the application wants to show of it
 * (`label`, `sortable`, `hidden`...), ie: for a data grid.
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
   * Human readable name, ie: the header of the column in a grid.
   */
  label?: string;
  description?: string;
  /**
   * Whether the data can be sorted by the column, a presentation hint
   * (consumers default to true).
   */
  sortable?: boolean;
  /**
   * Whether the data can be filtered by the column, a presentation hint
   * (consumers default to true).
   */
  filterable?: boolean;
  /**
   * Whether the column is hidden by default.
   */
  hidden?: boolean;
  /**
   * Width hints in pixels.
   */
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  align?: "left" | "right" | "center";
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
 * The properties of a column that can be overridden with `QColumnModel.with()`.
 */
export type QColumnPatch = Partial<Omit<QColumn, "id">>;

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
 * const model = new QColumnModel({
 *   columns: [
 *     { id: "id", type: { kind: "number", integer: true } },
 *     { id: "name", type: { kind: "string", maxLength: 50 } },
 *   ],
 * })
 *   .with({ id: { hidden: true }, name: { label: "Product name" } });
 *
 * model.getColumn("name")?.label; // "Product name"
 * model.getJsType("id"); // "number"
 * model.pick(["name"]).ids(); // ["name"]
 * ```
 */
export class QColumnModel {
  readonly #columns: readonly Readonly<QColumn>[];
  readonly #byId: ReadonlyMap<string, Readonly<QColumn>>;

  /**
   * @throws {Error} when a column id is duplicated
   */
  constructor(params?: { columns?: readonly QColumn[] }) {
    const { columns = [] } = params ?? {};
    const byId = new Map<string, Readonly<QColumn>>();
    for (const column of columns) {
      if (byId.has(column.id)) {
        throw new Error(`Duplicate column id: ${column.id}`);
      }
      byId.set(column.id, Object.freeze({ ...column }));
    }
    this.#byId = byId;
    this.#columns = Object.freeze([...byId.values()]);
  }

  /**
   * The columns, in order.
   */
  get columns(): readonly Readonly<QColumn>[] {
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
  getColumn = (id: string): Readonly<QColumn> | null =>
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
   */
  pick = (ids: readonly string[]): QColumnModel =>
    new QColumnModel({
      columns: ids.map((id) => this.#getOrThrow(id)),
    });

  /**
   * A model without the columns.
   *
   * @throws {Error} when a column doesn't exist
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
   * A model with properties of columns overridden (merged on the column, the
   * `id` can't change).
   *
   * @throws {Error} when a column doesn't exist
   *
   * @example
   * ```typescript
   * model.with({ price: { label: "Price (EUR)", align: "right" } });
   * ```
   */
  with = (patches: Readonly<Record<string, QColumnPatch>>): QColumnModel => {
    for (const id of Object.keys(patches)) {
      this.#getOrThrow(id);
    }
    return new QColumnModel({
      columns: this.#columns.map((column) => {
        const patch = patches[column.id];
        return patch === undefined ? column : { ...column, ...patch };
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
   * model.withRepresentations({ datetime: "date", bigint: "bigint" });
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

  *[Symbol.iterator](): IterableIterator<Readonly<QColumn>> {
    yield* this.#columns;
  }

  /**
   * A JSON serializable representation: the list of columns.
   */
  toJSON = (): readonly Readonly<QColumn>[] => this.#columns;

  #getOrThrow(id: string): Readonly<QColumn> {
    const column = this.#byId.get(id);
    if (column === undefined) {
      throw new Error(`Unknown column id: ${id}`);
    }
    return column;
  }
}
