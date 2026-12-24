import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { QAbortedError } from "../errors/q-aborted-error";
import { QQueryFailedError } from "../errors/q-query-failed-error";
import { QMeta } from "../meta/q-meta";
import { createSqlSpan } from "./datasource.factories";
import {
  assertValidDefaultTimeouts,
  combineSignals,
  createQueryFailure,
  createQuerySignal,
  createQueryTimer,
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
    [
      "postgres serialization failure of Bun.sql",
      { code: "ERR_POSTGRES_SERVER_ERROR", errno: "40001" },
    ],
    [
      "postgres deadlock of Bun.sql",
      { code: "ERR_POSTGRES_SERVER_ERROR", errno: "40P01" },
    ],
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
    [
      "postgres unique violation of Bun.sql",
      { code: "ERR_POSTGRES_SERVER_ERROR", errno: "23505" },
    ],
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

const waitForAbort = async (
  signal: AbortSignal | undefined
): Promise<unknown> => {
  await vi.waitFor(() => {
    expect(signal?.aborted).toBe(true);
  });
  return signal?.reason;
};

describe(createQueryTimer, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const createTimer = () => {
    const span = createSqlSpan({ sql: "SELECT 1", params: [] });
    return { span, timer: createQueryTimer(span) };
  };

  it("should count a second wait, when the query didn't run", () => {
    const { span, timer } = createTimer();
    vi.advanceTimersByTime(10);
    timer.start();
    timer.wait();
    vi.advanceTimersByTime(30);
    timer.start();
    vi.advanceTimersByTime(5);
    timer.stop();

    expect(span).toMatchObject({ timeMs: 5, acquireTimeMs: 40 });

    const aborted = createTimer();
    aborted.timer.start();
    aborted.timer.wait();
    vi.advanceTimersByTime(30);
    aborted.timer.fail();

    expect(aborted.span).toMatchObject({ timeMs: 0, acquireTimeMs: 30 });
  });

  it.for(["stop", "fail"] as const)(
    "should separate the wait from the query on %s()",
    (end) => {
      const { span, timer } = createTimer();
      vi.advanceTimersByTime(30);
      timer.start();
      vi.advanceTimersByTime(5);
      timer[end]();

      expect(span).toMatchObject({ acquireTimeMs: 30, timeMs: 5 });
    }
  );

  it("should only count a wait when it fails without a connection", () => {
    const { span, timer } = createTimer();
    vi.advanceTimersByTime(30);
    timer.fail();

    expect(span).toMatchObject({ acquireTimeMs: 30, timeMs: 0 });

    // aborted, it gets the connection later
    vi.advanceTimersByTime(100);
    timer.start();

    expect(span).toMatchObject({ acquireTimeMs: 30, timeMs: 0 });
  });

  it("should count everything as the query when the wait isn't known", () => {
    const { span, timer } = createTimer();
    vi.advanceTimersByTime(30);
    timer.stop();

    expect(span.timeMs).toBe(30);
    expect(span.acquireTimeMs).toBeUndefined();
  });
});

describe(createQuerySignal, () => {
  it("should be undefined without signal nor timeout", () => {
    expect(
      createQuerySignal({ options: undefined, defaultTimeout: undefined })
    ).toBeUndefined();
  });

  it("should return the signal as is without timeout", () => {
    const { signal } = new AbortController();

    expect(
      createQuerySignal({ options: { signal }, defaultTimeout: undefined })
    ).toBe(signal);
  });

  it.each([
    ["the timeout option", { timeout: 5 }, undefined],
    ["the default timeout", undefined, 5],
    ["the option rather than the default", { timeout: 5 }, 60_000],
  ])(
    "should abort with a TimeoutError after %s",
    async (_name, options, defaultTimeout) => {
      const signal = createQuerySignal({ options, defaultTimeout });

      expect(signal?.aborted).toBe(false);
      await expect(waitForAbort(signal)).resolves.toMatchObject({
        name: "TimeoutError",
      });
    }
  );

  it("should disable the default timeout with Infinity", () => {
    expect(
      createQuerySignal({ options: { timeout: Infinity }, defaultTimeout: 5 })
    ).toBeUndefined();
  });

  it("should abort with the reason of the custom signal when it's the first", () => {
    const controller = new AbortController();
    const signal = createQuerySignal({
      options: { signal: controller.signal, timeout: 60_000 },
      defaultTimeout: undefined,
    });
    controller.abort("client left");

    expect(signal?.reason).toBe("client left");
  });

  it("should abort with the timeout when it's before the custom signals", async () => {
    const signal = createQuerySignal({
      options: { signal: new AbortController().signal, timeout: 5 },
      defaultTimeout: undefined,
      transactionSignal: new AbortController().signal,
    });

    await expect(waitForAbort(signal)).resolves.toMatchObject({
      name: "TimeoutError",
    });
  });

  it("should abort with the transaction signal", () => {
    const transaction = new AbortController();
    const signal = createQuerySignal({
      options: { timeout: 60_000 },
      defaultTimeout: undefined,
      transactionSignal: transaction.signal,
    });
    transaction.abort("tx");

    expect(signal?.reason).toBe("tx");
  });

  it.each([-1, 1.5, Number.NaN, 2_147_483_648])(
    "should refuse the timeout %s",
    (timeout) => {
      expect(() =>
        createQuerySignal({ options: { timeout }, defaultTimeout: undefined })
      ).toThrow(/Invalid timeout/);
      expect(() => {
        assertValidDefaultTimeouts({ query: { timeout } });
      }).toThrow(RangeError);
      expect(() => {
        assertValidDefaultTimeouts({ stream: { timeout } });
      }).toThrow(RangeError);
    }
  );

  it("should accept valid default timeouts", () => {
    expect(() => {
      assertValidDefaultTimeouts(undefined);
      assertValidDefaultTimeouts({
        query: { timeout: 0 },
        stream: { timeout: Infinity },
      });
    }).not.toThrow();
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

  it("should be a QUERY_CONFLICT when isConflict is set, unless aborted", () => {
    const params = { error, message: "conflict", meta, isConflict: true };

    const { error: conflict } = createQueryFailure({
      ...params,
      signal: undefined,
    });
    const { error: aborted } = createQueryFailure({
      ...params,
      signal: AbortSignal.abort("stop"),
    });

    expect(conflict).toStrictEqual({
      message: "conflict",
      code: "QUERY_CONFLICT",
      cause: error,
    });
    expect(aborted?.code).toBe("ABORTED");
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

    const conflict = createStreamError(error, "driver", undefined, true);

    expect(conflict).toMatchObject({ code: "QUERY_CONFLICT", cause: error });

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
