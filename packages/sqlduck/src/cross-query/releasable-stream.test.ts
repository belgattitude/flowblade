import { setTimeout as sleep } from "node:timers/promises";

import { QErrors } from "@flowblade/core";
import { describe, expect, it, vi } from "vitest";

import { createReleasableStream } from "./releasable-stream.ts";

const createStream = (options?: { idleTimeoutMs?: number }) => {
  const controller = new AbortController();
  const release = vi.fn<
    (isAborted: boolean) => Promise<{
      type: "cross-query:cleanup";
      timeMs: number;
      affectedRows: number;
    }>
  >(async () => {
    return { type: "cross-query:cleanup", timeMs: 0, affectedRows: 0 };
  });
  const stream = createReleasableStream({
    createRows: async function* rows() {
      yield 1;
      yield 2;
    },
    idleTimeoutMs: options?.idleTimeoutMs ?? Infinity,
    signal: controller.signal,
    release,
    onIdleTimeout: () => {},
  });
  return { controller, release, rows: stream.iterate() };
};

const waitTicks = async (ticks: number): Promise<void> => {
  for (let i = 0; i < ticks; i++) {
    // oxlint-disable-next-line no-await-in-loop -- one microtask at a time
    await Promise.resolve();
  }
};

describe(createReleasableStream, () => {
  // whenever the abort happens while a row is handed over
  it.each(Array.from({ length: 12 }, (_, ticks) => ticks))(
    "releases when aborted %i ticks after the read",
    async (ticks) => {
      const { controller, release, rows } = createStream();
      const reason = new Error("stop");

      const first = rows.next().catch((error_: unknown) => error_);
      await waitTicks(ticks);
      controller.abort(reason);
      await first;
      // the consumer doesn't read anymore
      await sleep(5);

      expect(release).toHaveBeenCalledExactlyOnceWith(true);
    }
  );

  it("tells the release when the stream is left unread, not when it ends", async () => {
    const unread = createStream({ idleTimeoutMs: 10 });
    await unread.rows.next();
    await vi.waitFor(() => {
      expect(unread.release).toHaveBeenCalledExactlyOnceWith(true);
    });

    await expect(unread.rows.next()).rejects.toBeInstanceOf(QErrors.Aborted);

    const complete = createStream();

    await expect(Array.fromAsync(complete.rows)).resolves.toStrictEqual([1, 2]);
    expect(complete.release).toHaveBeenCalledExactlyOnceWith(false);
  });
});
