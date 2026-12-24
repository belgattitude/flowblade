/* oxlint-disable promise/prefer-await-to-callbacks -- the api of mysql2 */
import type { DriverColumns } from "@flowblade/core/datasource";
import type {
  MssqlDialectConfig,
  MysqlPool,
  MysqlPoolConnection,
  PostgresPool,
  PostgresPoolClient,
} from "kysely";

import { getColumnsCapture } from "../internal/capture-columns.ts";
import {
  endLostCursor,
  endLostStream,
  watchMysqlConnection,
  watchPostgresClient,
} from "../internal/end-lost-streams.ts";

type Tedious = Pick<MssqlDialectConfig["tedious"], "Request">;
type ColumnsOf<TDatabase extends DriverColumns["database"]> = Extract<
  DriverColumns,
  { database: TDatabase }
>["columns"];

/**
 * The same object with one method replaced. The others run on the object itself,
 * which can have private fields.
 */
const withMethod = <T extends object>(
  target: T,
  name: keyof T,
  method: unknown
): T =>
  new Proxy(target, {
    get: (object, property) => {
      if (property === name) {
        return method;
      }
      const value: unknown = Reflect.get(object, property, object);
      return typeof value === "function"
        ? (value.bind(object) as unknown)
        : value;
    },
    set: (object, property, value) =>
      Reflect.set(object, property, value, object),
  });

/** The dialects keep a connection by client: always give them the same one. */
const createCache = <T extends object>(wrap: (target: T) => T) => {
  const cache = new WeakMap<T, T>();
  return (target: T): T => {
    const wrapped = cache.get(target) ?? wrap(target);
    cache.set(target, wrapped);
    return wrapped;
  };
};

const wrapPostgresPool = (pool: PostgresPool): PostgresPool => {
  const wrapClient = createCache((client: PostgresPoolClient) => {
    const watch = watchPostgresClient(client);
    return withMethod(client, "query", (...args: unknown[]): unknown => {
      endLostCursor(args.at(0), watch);
      const capture = getColumnsCapture();
      const query = client.query as (...params: unknown[]) => unknown;
      const pending = query.apply(client, args);
      if (capture === undefined || !(pending instanceof Promise)) {
        // ie: a cursor
        return pending;
      }
      return pending.then((result: { fields?: ColumnsOf<"postgres"> }) => {
        capture.source = result.fields && {
          database: "postgres",
          columns: result.fields,
        };
        return result;
      });
    });
  });
  return withMethod(pool, "connect", (...args: unknown[]): unknown => {
    if (args.length > 0) {
      // connect(callback): not the one of Kysely
      const { connect } = pool as {
        connect: (...params: unknown[]) => unknown;
      };
      return connect.apply(pool, args);
    }
    return pool.connect().then(wrapClient);
  });
};

const wrapMysqlPool = (pool: MysqlPool): MysqlPool => {
  const wrapConnection = createCache((connection: MysqlPoolConnection) => {
    const watch = watchMysqlConnection(connection);
    return withMethod(
      connection,
      "query",
      (
        sql: string,
        parameters: unknown,
        callback?: (...args: unknown[]) => void
      ): unknown => {
        const capture = getColumnsCapture();
        if (callback === undefined) {
          // a stream
          return endLostStream(connection.query(sql, parameters), watch);
        }
        return connection.query(sql, parameters, (...args: unknown[]) => {
          const fields = args.at(2);
          if (capture !== undefined) {
            capture.source = Array.isArray(fields)
              ? { database: "mysql", columns: fields as ColumnsOf<"mysql"> }
              : undefined;
          }
          callback(...args);
        });
      }
    );
  });
  return withMethod(
    pool,
    "getConnection",
    (callback: Parameters<MysqlPool["getConnection"]>[0]) => {
      pool.getConnection((error, connection) => {
        callback(
          error,
          // undefined after an error
          (connection as MysqlPoolConnection | undefined) === undefined
            ? connection
            : wrapConnection(connection)
        );
      });
    }
  );
};

const wrapTedious = (tedious: Tedious): Tedious => {
  const { Request } = tedious;
  class RequestWithColumns extends Request {
    constructor(...args: ConstructorParameters<typeof Request>) {
      super(...args);
      const capture = getColumnsCapture();
      if (capture !== undefined) {
        let resultCount = 0;
        this.on("columnMetadata", (columns: ColumnsOf<"mssql">) => {
          resultCount += 1;
          // the rows of several results are mixed
          capture.source =
            resultCount === 1 ? { database: "mssql", columns } : undefined;
        });
      }
    }
  }
  return { ...tedious, Request: RequestWithColumns };
};

/**
 * Let a `KyselyDatasource` know the columns of its results
 * (`meta.columnModel`), which the dialects of Kysely drop. Wrap what you give to
 * the dialect: the pool of Postgres (`pg`) or MySQL (`mysql2`), or `tedious` for
 * SQL Server (already done by `createKyselyMssqlDialect()`).
 *
 * With `pg` and `mysql2`, a stream also fails when its connection is lost (ie: the
 * database restarts). It waits forever without the wrapper.
 *
 * @example
 * ```typescript
 * import { KyselyDatasource, withColumnModel } from "@flowblade/source-kysely";
 * import { Kysely, PostgresDialect } from "kysely";
 * import { Pool } from "pg";
 *
 * const db = new Kysely<DB>({
 *   dialect: new PostgresDialect({
 *     pool: withColumnModel(new Pool({ connectionString })),
 *   }),
 * });
 * const ds = new KyselyDatasource({ connection: db });
 *
 * const { meta } = await ds.query(query);
 * meta.columnModel?.getColumn("price")?.type;
 * // { kind: "decimal", precision: 10, scale: 2, as: "string" }
 * ```
 *
 * @throws {TypeError} when it's neither a pool nor `tedious`
 */
export const withColumnModel = <T extends MysqlPool | PostgresPool | Tedious>(
  driver: T
): T => {
  if ("Request" in driver) {
    return wrapTedious(driver) as T;
  }
  if ("getConnection" in driver) {
    return wrapMysqlPool(driver) as T;
  }
  if ("connect" in driver) {
    return wrapPostgresPool(driver) as T;
  }
  throw new TypeError(
    "withColumnModel() needs a pool of pg or mysql2, or the tedious module"
  );
};
