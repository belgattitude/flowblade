import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LoadProgress } from "./progress-collector.ts";
import { createProgressReporter } from "./progress-reporter.ts";

describe(createProgressReporter, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("without progress options", () => {
    it("does nothing", async () => {
      const reporter = createProgressReporter(undefined);
      reporter.start();
      vi.advanceTimersByTime(10_000);

      expect(reporter.yieldRequest.requested).toBe(false);
      expect(reporter.isDue(0, 5000)).toBe(false);
      expect(reporter.hasUnreportedRows(5000)).toBe(false);

      await reporter.report(5000);
      reporter.stop();
    });
  });

  describe("everyRows", () => {
    it("is due when a multiple is crossed, without a timer", () => {
      const reporter = createProgressReporter({
        everyRows: 1000,
        onProgress: () => {},
      });
      reporter.start();
      vi.advanceTimersByTime(10_000);

      expect(reporter.yieldRequest.requested).toBe(false);
      expect(reporter.isDue(0, 999)).toBe(false);
      expect(reporter.isDue(0, 1000)).toBe(true);
      expect(reporter.isDue(1000, 1999)).toBe(false);
      expect(reporter.isDue(1999, 2048)).toBe(true);

      reporter.stop();
    });
  });

  describe("intervalMs", () => {
    it("requests a yield once the interval is over, then re-arms after the report", async () => {
      const reporter = createProgressReporter({
        intervalMs: 500,
        onProgress: () => {},
      });
      reporter.start();

      expect(reporter.yieldRequest.requested).toBe(false);
      expect(reporter.isDue(0, 100)).toBe(false);

      vi.advanceTimersByTime(500);

      expect(reporter.yieldRequest.requested).toBe(true);
      expect(reporter.isDue(0, 100)).toBe(true);

      await reporter.report(100);

      expect(reporter.yieldRequest.requested).toBe(false);
      expect(reporter.isDue(100, 200)).toBe(false);

      vi.advanceTimersByTime(500);

      expect(reporter.yieldRequest.requested).toBe(true);

      reporter.stop();
    });

    it("uses 1000ms by default", () => {
      const reporter = createProgressReporter({ onProgress: () => {} });
      reporter.start();
      vi.advanceTimersByTime(999);

      expect(reporter.yieldRequest.requested).toBe(false);

      vi.advanceTimersByTime(1);

      expect(reporter.yieldRequest.requested).toBe(true);

      reporter.stop();
    });

    it("is due after every chunk with intervalMs 0, without a timer", () => {
      const reporter = createProgressReporter({
        intervalMs: 0,
        onProgress: () => {},
      });
      reporter.start();

      expect(reporter.yieldRequest.requested).toBe(false);
      expect(reporter.isDue(0, 10)).toBe(true);

      reporter.stop();
    });

    it("stops the timer", () => {
      const reporter = createProgressReporter({
        intervalMs: 500,
        onProgress: () => {},
      });
      reporter.start();
      reporter.stop();
      vi.advanceTimersByTime(5000);

      expect(reporter.yieldRequest.requested).toBe(false);
    });
  });

  describe("report", () => {
    it("gives the total rows and awaits the callback", async () => {
      const calls: LoadProgress[] = [];
      let finished = false;
      const reporter = createProgressReporter({
        everyRows: 10,
        onProgress: async (progress) => {
          calls.push(progress);
          await Promise.resolve();
          finished = true;
        },
      });
      reporter.start();
      await reporter.report(42);

      expect(finished).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.totalRows).toBe(42);
    });

    it("propagates the error of the callback", async () => {
      const reporter = createProgressReporter({
        everyRows: 10,
        onProgress: () => {
          throw new Error("boom");
        },
      });
      reporter.start();

      await expect(reporter.report(10)).rejects.toThrow("boom");
    });
  });

  describe("hasUnreportedRows", () => {
    it("is true until the total is reported", async () => {
      const reporter = createProgressReporter({
        everyRows: 1000,
        onProgress: () => {},
      });
      reporter.start();

      expect(reporter.hasUnreportedRows(10)).toBe(true);

      await reporter.report(10);

      expect(reporter.hasUnreportedRows(10)).toBe(false);
      expect(reporter.hasUnreportedRows(20)).toBe(true);
    });
  });
});
