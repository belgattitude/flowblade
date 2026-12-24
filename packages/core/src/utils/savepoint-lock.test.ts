import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import { SavepointLock } from "./savepoint-lock";

describe(SavepointLock, () => {
  it("should let the queries run together, and a savepoint wait for them", async () => {
    const lock = new SavepointLock();
    const events: string[] = [];
    const first = await lock.acquireForQuery();
    const second = await lock.acquireForQuery();
    const holding = (async () => {
      const hold = await lock.holdForSavepoint();
      events.push("savepoint");
      return hold;
    })();
    const third = (async () => {
      const release = await lock.acquireForQuery();
      events.push("query");
      release();
    })();
    first();
    first();
    await sleep(0);

    expect(events).toStrictEqual([]);

    second();
    const { release } = await holding;
    await sleep(0);

    // the query asked after the savepoint: it waits for its end
    expect(events).toStrictEqual(["savepoint"]);

    release();
    await third;

    expect(events).toStrictEqual(["savepoint", "query"]);
  });

  it("should refuse a query of the callback holding it, until the release", async () => {
    const lock = new SavepointLock();
    const { run, release } = await lock.holdForSavepoint();
    await run(async () => {
      await expect(lock.acquireForQuery()).rejects.toThrow("still open");
      await expect(lock.holdForSavepoint()).rejects.toThrow("still open");
      // another transaction
      await expect(new SavepointLock().acquireForQuery()).resolves.toBeTypeOf(
        "function"
      );

      release();

      await expect(lock.acquireForQuery()).resolves.toBeTypeOf("function");
    });
  });

  it("should stop waiting when the signal aborts, and let the next ones go", async () => {
    const lock = new SavepointLock();
    const controller = new AbortController();
    const reason = new Error("stop");
    const release = await lock.acquireForQuery();
    const savepoint = lock.holdForSavepoint(controller.signal);
    const query = lock.acquireForQuery();
    controller.abort(reason);

    await expect(savepoint).rejects.toBe(reason);
    // it only waited for the savepoint
    await expect(query).resolves.toBeTypeOf("function");

    release();
  });
});
