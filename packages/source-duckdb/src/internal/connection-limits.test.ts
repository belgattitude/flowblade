import { setTimeout as sleep } from "node:timers/promises";

import { DuckDBInstance } from "@duckdb/node-api";
import { describe, expect, it, vi } from "vitest";

import { DuckdbConnectionManager } from "../connection/duckdb-connection-manager.ts";
import { DuckdbIdleTimeoutError } from "../connection/duckdb-timeout-errors.ts";
import { Activity, watchIdle } from "./connection-limits.ts";

describe(watchIdle, () => {
  it("should never report a running query, even with the shortest timeout", async () => {
    const activity = new Activity();
    const onIdle = vi.fn<() => void>();
    activity.start();
    const stop = watchIdle({ activity, idleTimeoutMs: 1, onIdle });
    await sleep(20);

    expect(onIdle).not.toHaveBeenCalled();

    activity.end();

    await expect.poll(() => onIdle.mock.calls.length).toBe(1);

    stop();
  });
});

describe("default limits of a connection", () => {
  it("should give back a connection left unused for 10 minutes", async () => {
    vi.useFakeTimers();
    try {
      const instance = await DuckDBInstance.create(":memory:");
      const manager = new DuckdbConnectionManager({ instance });
      const { signal, release } = await manager.acquire();
      await vi.advanceTimersByTimeAsync(10 * 60_000 - 1000);

      expect(signal?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(2000);

      expect(signal?.reason).toBeInstanceOf(DuckdbIdleTimeoutError);

      release();
      instance.closeSync();
    } finally {
      vi.useRealTimers();
    }
  });
});
