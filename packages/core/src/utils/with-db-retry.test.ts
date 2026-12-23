import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as QErrors from "../errors/index";
import { QMeta } from "../meta/q-meta";
import { QResult } from "../query-result/q-result";
import type { QErrorCode } from "../query-result/types";
import { isTransientDbError } from "./is-transient-db-error";
import {
  assertValidDefaultRetry,
  resolveRetry,
  withDbRetry,
} from "./with-db-retry";

const createDeadlock = () =>
  Object.assign(new Error("deadlock detected"), { code: "40P01" });

const createFailure = (code: QErrorCode, cause: unknown = createDeadlock()) =>
  new QResult({
    meta: new QMeta({}),
    error: { message: "failed", code, cause },
  });

/** Fails `failures` times, then returns "done". */
const createOperation = (failures: number, createError = createDeadlock) => {
  let calls = 0;
  return vi.fn<(params: { signal?: AbortSignal }) => Promise<string>>(
    async () => {
      calls++;
      if (calls <= failures) {
        throw createError();
      }
      return "done";
    }
  );
};

describe(withDbRetry, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Runs the retries without waiting, returns their delays. */
  const run = async (
    operation: Parameters<typeof withDbRetry>[0],
    options?: Parameters<typeof withDbRetry>[1]
  ) => {
    const delays: number[] = [];
    const [settled] = await Promise.all([
      Promise.allSettled([
        withDbRetry(operation, {
          ...options,
          onRetry: ({ delayMs }) => {
            delays.push(delayMs);
          },
        }),
      ]),
      vi.runAllTimersAsync(),
    ]);
    return { outcome: settled[0], delays };
  };

  it("should return the value of the first success", async () => {
    const operation = createOperation(2);

    await expect(run(operation)).resolves.toStrictEqual({
      outcome: { status: "fulfilled", value: "done" },
      delays: [125, 250],
    });
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("should throw the last error after 4 attempts by default", async () => {
    const operation = createOperation(10);
    const { outcome, delays } = await run(operation);

    expect(outcome).toMatchObject({
      status: "rejected",
      reason: { code: "40P01" },
    });
    expect(operation).toHaveBeenCalledTimes(4);
    expect(delays).toStrictEqual([125, 250, 500]);
  });

  it("should double the delay up to maxDelayMs, with a full jitter", async () => {
    const options = { maxAttempts: 6, baseDelayMs: 10, maxDelayMs: 50 };

    const half = await run(createOperation(5), options);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const lowest = await run(createOperation(5), options);
    vi.spyOn(Math, "random").mockReturnValue(0.999_999);
    const highest = await run(createOperation(5), options);

    expect(half.delays).toStrictEqual([5, 10, 20, 25, 25]);
    expect(lowest.delays).toStrictEqual([0, 0, 0, 0, 0]);
    expect(highest.delays).toStrictEqual([9, 19, 39, 49, 49]);
  });

  it("should give the signal to each attempt", async () => {
    const { signal } = new AbortController();
    const operation = createOperation(2);
    await run(operation, { signal });

    expect(operation.mock.calls).toStrictEqual([
      [{ signal }],
      [{ signal }],
      [{ signal }],
    ]);

    const withoutSignal = createOperation(0);
    await run(withoutSignal);

    expect(withoutSignal.mock.calls).toStrictEqual([[{}]]);
  });

  it("should not retry with a single attempt", async () => {
    const operation = createOperation(1);
    const { outcome } = await run(operation, { maxAttempts: 1 });

    expect(outcome.status).toBe("rejected");
    expect(operation).toHaveBeenCalledOnce();
  });

  it("should not retry the other errors, a lost connection included", async () => {
    const operation = createOperation(1, () =>
      Object.assign(new Error("reset"), { code: "ECONNRESET" })
    );
    const { outcome } = await run(operation);

    expect(outcome).toMatchObject({ reason: { code: "ECONNRESET" } });
    expect(operation).toHaveBeenCalledOnce();
  });

  it("should use shouldRetry instead of the default", async () => {
    const shouldRetry = vi.fn<(error: unknown) => boolean>(
      (failure) => (failure as { code?: string }).code === "53300"
    );
    const refused = createOperation(1, () =>
      Object.assign(new Error("too many clients"), { code: "53300" })
    );
    const conflicting = createOperation(1);

    await expect(run(refused, { shouldRetry })).resolves.toMatchObject({
      outcome: { value: "done" },
    });
    await expect(run(conflicting, { shouldRetry })).resolves.toMatchObject({
      outcome: { status: "rejected" },
    });
    expect(conflicting).toHaveBeenCalledOnce();
  });

  it("should retry an operation returning a failed QResult", async () => {
    const conflict = createFailure("QUERY_CONFLICT");
    const success = new QResult({ meta: new QMeta({}), data: [1] });
    const operation = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce(conflict)
      .mockResolvedValueOnce(createFailure("TRANSACTION_CONFLICT"))
      .mockResolvedValueOnce(success);
    const { outcome } = await run(operation);

    expect(outcome).toStrictEqual({ status: "fulfilled", value: success });

    // the last failed result is returned, not thrown
    const failing = await run(async () => conflict);

    expect(failing.outcome).toStrictEqual({
      status: "fulfilled",
      value: conflict,
    });
    expect(failing.delays).toHaveLength(3);
  });

  it("should give shouldRetry the error queryOrThrow() would throw", async () => {
    const cause = createDeadlock();
    const shouldRetry = vi.fn<(error: unknown) => boolean>(() => false);
    await run(async () => createFailure("QUERY_FAILED", cause), {
      shouldRetry,
    });
    const [error] = shouldRetry.mock.calls[0] ?? [];

    expect(error).toBeInstanceOf(QErrors.QueryFailed);
    expect(error).toHaveProperty("cause", cause);
  });

  it("should never retry what was ended on purpose", async () => {
    const shouldRetry = vi.fn<(error: unknown) => boolean>(() => true);
    const operations = [
      async () => createFailure("ABORTED", new Error("timeout")),
      async () => createFailure("ROLLED_BACK", new QErrors.RolledBack("no")),
      () => Promise.reject(new QErrors.Aborted("stop")),
      () => Promise.reject(new QErrors.RolledBack("no")),
      () => Promise.reject(new QErrors.DomainRollback("sold out")),
    ];
    const results = await Promise.all(
      operations.map((operation) => run(operation, { shouldRetry }))
    );

    expect(results.flatMap(({ delays }) => delays)).toStrictEqual([]);
    expect(shouldRetry).not.toHaveBeenCalled();
  });

  it("should stop with the abort reason when aborted during the wait", async () => {
    const controller = new AbortController();
    const operation = createOperation(10);
    const reason = new Error("client gone");
    const { outcome } = await run(operation, {
      signal: controller.signal,
      // called while waiting, before any retry
      shouldRetry: () => {
        setTimeout(() => {
          controller.abort(reason);
        }, 10);
        return true;
      },
    });

    expect(outcome).toStrictEqual({ status: "rejected", reason });
    expect(operation).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);

    // already aborted: it never runs
    const aborted = await run(operation, { signal: controller.signal });

    expect(aborted.outcome).toStrictEqual({ status: "rejected", reason });
    expect(operation).toHaveBeenCalledOnce();
  });

  it.for([
    [{ maxAttempts: 0 }, "retry.maxAttempts must be a positive integer, got 0"],
    [
      { maxAttempts: 1.5 },
      "retry.maxAttempts must be a positive integer, got 1.5",
    ],
    [
      { baseDelayMs: -1 },
      "retry.baseDelayMs must be a non-negative finite number, got -1",
    ],
    [
      { maxDelayMs: Infinity },
      "retry.maxDelayMs must be a non-negative finite number, got Infinity",
    ],
    [
      { baseDelayMs: 200, maxDelayMs: 100 },
      "retry.baseDelayMs can't be longer than maxDelayMs (100)",
    ],
    [
      { baseDelayMs: 6000 },
      "retry.baseDelayMs can't be longer than maxDelayMs (5000)",
    ],
  ] as const)(
    "should reject invalid options (%o)",
    async ([options, message]) => {
      const operation = createOperation(0);
      const { outcome } = await run(operation, options);

      expect(outcome).toStrictEqual({
        status: "rejected",
        reason: new RangeError(message),
      });
      expect(operation).not.toHaveBeenCalled();
    }
  );
});

describe(resolveRetry, () => {
  it("should accept delays that can't be reached when they aren't set together", () => {
    // the datasource limits the delays of all its calls
    expect(() =>
      resolveRetry({ baseDelayMs: 6000 }, { maxDelayMs: 1000 })
    ).not.toThrow();
    expect(() =>
      resolveRetry({ maxDelayMs: 100 }, { baseDelayMs: 200 })
    ).not.toThrow();
    // shorter than the default base delay: a way to limit it
    expect(() => resolveRetry({ maxDelayMs: 50 })).not.toThrow();
    expect(() =>
      resolveRetry({ baseDelayMs: 100, maxDelayMs: 100 })
    ).not.toThrow();
  });
});

describe(assertValidDefaultRetry, () => {
  it("should refuse invalid options of the queries and the transactions", () => {
    expect(() => {
      assertValidDefaultRetry({ query: { retry: { maxAttempts: 0 } } });
    }).toThrow(
      new RangeError("retry.maxAttempts must be a positive integer, got 0")
    );
    expect(() => {
      assertValidDefaultRetry({ transaction: { retry: { baseDelayMs: -1 } } });
    }).toThrow(
      new RangeError(
        "retry.baseDelayMs must be a non-negative finite number, got -1"
      )
    );
  });

  it("should accept the valid ones", () => {
    expect(() => {
      assertValidDefaultRetry(undefined);
      assertValidDefaultRetry({});
      assertValidDefaultRetry({
        query: { retry: true },
        transaction: { retry: false },
      });
      assertValidDefaultRetry({ query: { retry: { maxAttempts: 1 } } });
    }).not.toThrow();
  });
});

describe(isTransientDbError, () => {
  it("should recognize the conflicts, also as a cause", () => {
    const conflicts = [
      createDeadlock(),
      Object.assign(new Error("tedious"), { number: 1205 }),
      Object.assign(new Error("mysql2"), { errno: 1213 }),
      new QErrors.QueryConflict("conflict"),
      new QErrors.TransactionConflict("conflict"),
      new QErrors.QueryFailed("failed", { cause: createDeadlock() }),
    ];

    expect(conflicts.filter(isTransientDbError)).toStrictEqual(conflicts);
  });

  it("should not recognize the other errors", () => {
    const others = [
      new Error("syntax error"),
      Object.assign(new Error("reset"), { code: "ECONNRESET" }),
      Object.assign(new Error("duplicate key"), { code: "23505" }),
      new QErrors.QueryFailed("failed", { cause: new Error("syntax error") }),
      undefined,
      null,
      "40P01",
    ];

    expect(others.filter(isTransientDbError)).toStrictEqual([]);
  });
});
