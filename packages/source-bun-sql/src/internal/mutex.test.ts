import { describe, expect, it } from "vitest";

import { Mutex } from "./mutex.ts";

describe(Mutex, () => {
  it("should be held by one caller at a time, in order", async () => {
    const mutex = new Mutex();
    const events: string[] = [];
    const run = async (name: string) => {
      const release = await mutex.acquire();
      events.push(`${name} starts`);
      await Bun.sleep(1);
      events.push(`${name} ends`);
      release();
    };

    await Promise.all([run("a"), run("b"), run("c")]);

    expect(events).toStrictEqual([
      "a starts",
      "a ends",
      "b starts",
      "b ends",
      "c starts",
      "c ends",
    ]);
  });

  it("should ignore a second release", async () => {
    const mutex = new Mutex();
    const release = await mutex.acquire();
    const second = mutex.acquire();
    const third = mutex.acquire(AbortSignal.timeout(20));

    release();
    release();
    await second;

    // the second one still holds it
    await expect(third).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("should not wait with an aborted signal", async () => {
    const reason = new Error("stop");

    await expect(new Mutex().acquire(AbortSignal.abort(reason))).rejects.toBe(
      reason
    );
  });

  it("should skip the callers that gave up", async () => {
    const mutex = new Mutex();
    const release = await mutex.acquire();
    const controller = new AbortController();
    const reason = new Error("stop");
    const second = mutex.acquire(controller.signal);
    const third = mutex.acquire();

    controller.abort(reason);

    await expect(second).rejects.toBe(reason);

    release();

    await expect(third).resolves.toBeTypeOf("function");
  });
});
