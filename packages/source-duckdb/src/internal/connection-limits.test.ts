import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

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
