import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

import { settleAfterAbort } from "./settle-after-abort";

const never = () => Promise.withResolvers<never>().promise;

describe(settleAfterAbort, () => {
  it("should return the result of the work, aborted or not", async () => {
    const work = async () => {
      await sleep(5);
      return "done";
    };

    await expect(settleAfterAbort(work(), undefined)).resolves.toBe("done");
    await expect(
      settleAfterAbort(work(), new AbortController().signal, 1)
    ).resolves.toBe("done");
    await expect(settleAfterAbort(work(), AbortSignal.abort())).resolves.toBe(
      "done"
    );
  });

  it("should not need Promise.withResolvers, missing in the older browsers", async () => {
    const withResolvers = vi
      .spyOn(Promise, "withResolvers")
      .mockImplementation(() => {
        throw new TypeError("Promise.withResolvers is not a function");
      });
    try {
      await expect(
        settleAfterAbort(Promise.resolve("done"), new AbortController().signal)
      ).resolves.toBe("done");
    } finally {
      withResolvers.mockRestore();
    }
  });

  it("should throw the error of the work", async () => {
    const error = new Error("failed");

    await expect(
      settleAfterAbort(Promise.reject(error), AbortSignal.abort())
    ).rejects.toBe(error);
  });

  it.for([0, 10])(
    "should not wait forever once aborted (after %sms)",
    async (delayMs) => {
      const controller = new AbortController();
      const reason = new Error("stop");
      const abort = async () => {
        await sleep(delayMs);
        controller.abort(reason);
      };
      if (delayMs === 0) {
        controller.abort(reason);
      } else {
        void abort();
      }

      await expect(
        settleAfterAbort(never(), controller.signal, 5)
      ).rejects.toBe(reason);
    }
  );
});
