import { describe, expect, it, vi } from "vitest";

import { QAbortedError } from "../errors/q-aborted-error";
import { QQueryFailedError } from "../errors/q-query-failed-error";
import { QMeta } from "../meta/q-meta";
import { createSqlSpan } from "./datasource.factories";
import {
  combineSignals,
  createQueryFailure,
  createSavepointName,
  createSpanLogger,
  createStreamError,
  getErrorMessage,
  isDriverTransactionConflict,
} from "./datasource.helpers";

describe(getErrorMessage, () => {
  it.for([
    ["an Error", new Error("Invalid column"), "Invalid column"],
    ["a string", "boom", "boom"],
    [
      "an array of errors (ie: tedious)",
      [new Error("first"), "second"],
      "first; second",
    ],
    ["an unknown value", { reason: "?" }, "Unknown error"],
    ["undefined", undefined, "Unknown error"],
  ] as const)("should return the message of %s", ([, error, expected]) => {
    expect(getErrorMessage(error)).toBe(expected);
  });

  it("should not throw on entries that can't be converted to a string", () => {
    expect(getErrorMessage([Object.create(null), "b"])).toBe(
      "Unknown error; b"
    );
  });
});

describe(isDriverTransactionConflict, () => {
  it.each([
    ["postgres serialization failure", { code: "40001" }],
    ["postgres deadlock", { code: "40P01" }],
    ["mysql deadlock", { errno: 1213, code: "ER_LOCK_DEADLOCK" }],
    ["sql state serialization failure", { sqlState: "40001" }],
    ["sql server deadlock", { number: 1205 }],
    ["sql server snapshot conflict", { number: 3960 }],
  ])("should recognize a %s", (_name, props) => {
    expect(
      isDriverTransactionConflict(Object.assign(new Error("x"), props))
    ).toBe(true);
  });

  it.each([
    ["postgres unique violation", { code: "23505" }],
    ["mysql duplicate entry", { errno: 1062 }],
    ["sql server invalid object", { number: 208 }],
    ["no code", {}],
  ])("should not recognize a %s", (_name, props) => {
    expect(
      isDriverTransactionConflict(Object.assign(new Error("x"), props))
    ).toBe(false);
  });

  it("should not recognize non objects", () => {
    expect(isDriverTransactionConflict("40001")).toBe(false);
    expect(isDriverTransactionConflict(null)).toBe(false);
    expect(isDriverTransactionConflict(undefined)).toBe(false);
  });
});

describe(combineSignals, () => {
  it("should return the defined signal, or undefined", () => {
    const { signal } = new AbortController();

    expect(combineSignals(undefined, undefined)).toBeUndefined();
    expect(combineSignals(signal, undefined)).toBe(signal);
    expect(combineSignals(undefined, signal)).toBe(signal);
  });

  it("should abort when either signal aborts", () => {
    const query = new AbortController();
    const transaction = new AbortController();
    const combined = combineSignals(query.signal, transaction.signal);

    expect(combined?.aborted).toBe(false);

    transaction.abort("tx");

    expect(combined?.aborted).toBe(true);
    expect(combined?.reason).toBe("tx");
  });
});

describe(createQueryFailure, () => {
  const meta = new QMeta({ name: "q" });
  const error = new Error("driver");

  it("should be a QUERY_FAILED with the driver error as cause", () => {
    const result = createQueryFailure({
      error,
      message: "driver",
      signal: undefined,
      meta,
    });

    expect(result.error).toStrictEqual({
      message: "driver",
      code: "QUERY_FAILED",
      cause: error,
    });
    expect(result.meta).toBe(meta);
  });

  it("should be ABORTED with the abort reason as cause, whatever the driver threw", () => {
    const controller = new AbortController();
    controller.abort("stop");
    const result = createQueryFailure({
      error,
      message: "interrupted",
      signal: controller.signal,
      meta,
    });

    expect(result.error).toStrictEqual({
      message: "interrupted",
      code: "ABORTED",
      cause: "stop",
    });
  });
});

describe(createStreamError, () => {
  it("should be a QueryFailed, or an Aborted when the signal is aborted", () => {
    const error = new Error("driver");
    const failed = createStreamError(error, "driver", undefined);

    expect(failed).toBeInstanceOf(QQueryFailedError);
    expect(failed.cause).toBe(error);

    const controller = new AbortController();
    controller.abort("stop");
    const aborted = createStreamError(error, "driver", controller.signal);

    expect(aborted).toBeInstanceOf(QAbortedError);
    expect(aborted.cause).toBe("stop");
  });
});

describe(createSavepointName, () => {
  it("should be unique", () => {
    expect(createSavepointName()).not.toBe(createSavepointName());
    expect(createSavepointName()).toMatch(/^flowblade_sp_\d+$/);
  });
});

describe(createSpanLogger, () => {
  const createLogger = () => {
    return {
      debug: vi.fn<() => void>(),
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
      error: vi.fn<() => void>(),
    };
  };
  const span = createSqlSpan({ sql: "select ?", params: [1], timeMs: 3 });

  it("should build the log properties, with the params by default", () => {
    const { props } = createSpanLogger({
      logger: createLogger(),
      source: "kysely",
      logParams: true,
    });

    expect(props("q", span, "query")).toStrictEqual({
      queryName: "q",
      source: "kysely",
      method: "query",
      type: "sql",
      sql: "select ?",
      params: [1],
      affectedRows: 0,
      timeMs: 3,
    });
  });

  it("should leave the params out when logParams is false", () => {
    const { props } = createSpanLogger({
      logger: createLogger(),
      source: "kysely",
      logParams: false,
    });

    expect(props("q", span, "query")).not.toHaveProperty("params");
  });

  it("should only log the name, source and method without span", () => {
    const { props } = createSpanLogger({
      logger: createLogger(),
      source: "knex",
      logParams: true,
    });

    expect(props("q", undefined, "query")).toStrictEqual({
      queryName: "q",
      source: "knex",
      method: "query",
    });
  });

  it("should log the queryOne() row count unless it's one", () => {
    const logger = createLogger();
    const { logRowCount } = createSpanLogger({
      logger,
      source: "knex",
      logParams: true,
    });
    const meta = new QMeta({ name: "q", spans: span });
    logRowCount(meta, 1);

    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.debug).not.toHaveBeenCalled();

    logRowCount(meta, 2);

    expect(logger.warn).toHaveBeenCalledOnce();

    logRowCount(meta, 0);

    expect(logger.debug).toHaveBeenCalledOnce();

    // no sql span: nothing to log
    logRowCount(new QMeta({ name: "q" }), 2);

    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
