import type { ChunkYieldRequest } from "../../utils/rows-to-converted-columns-chunks.ts";
import type { LoadProgressOptions } from "../types.ts";
import { crossedEveryRows } from "../utils/crossed-every-rows.ts";
import { createProgressCollector } from "./progress-collector.ts";

const DEFAULT_PROGRESS_INTERVAL_MS = 1000;

export type ProgressReporter = {
  /**
   * Given to the chunker: set when the interval is due, so the rows read so
   * far are yielded even if the chunk isn't full.
   */
  readonly yieldRequest: ChunkYieldRequest;
  /**
   * Start the first interval, once the load is about to read rows.
   */
  start: () => void;
  /**
   * Whether the progress must be reported after a chunk that went from
   * `previousRows` to `totalRows`.
   */
  isDue: (previousRows: number, totalRows: number) => boolean;
  /**
   * Call `onProgress`, awaiting it, and start the next interval.
   *
   * @throws {unknown} what `onProgress` throws
   */
  report: (totalRows: number) => Promise<void>;
  /**
   * Whether the final total still has to be reported (progress is enabled and
   * the last report doesn't include every row).
   */
  hasUnreportedRows: (totalRows: number) => boolean;
  /**
   * Stop the timer.
   */
  stop: () => void;
};

/**
 * Time based progress. Chunks can take long to fill with a slow source, so a
 * timer asks the chunker to yield the rows read so far once the interval is
 * due: progress doesn't depend on the chunk size. Not needed with intervalMs 0
 * (every chunk) or everyRows. Does nothing when `progress` is undefined.
 */
export const createProgressReporter = (
  progress: LoadProgressOptions | undefined
): ProgressReporter => {
  const intervalMs =
    progress === undefined || progress.everyRows !== undefined
      ? undefined
      : (progress.intervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS);
  const yieldRequest: ChunkYieldRequest = { requested: false };
  const collectProgress = createProgressCollector();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerFired = false;
  let reportedRows = 0;
  let lastProgressTime = performance.now();

  const arm = (): void => {
    clearTimeout(timer);
    timerFired = false;
    yieldRequest.requested = false;
    if (intervalMs !== undefined && intervalMs > 0) {
      timer = setTimeout(() => {
        timerFired = true;
        yieldRequest.requested = true;
      }, intervalMs);
      // Never keeps the process alive
      timer.unref();
    }
  };

  return {
    yieldRequest,
    start: () => {
      if (progress !== undefined) {
        lastProgressTime = performance.now();
        arm();
      }
    },
    isDue: (previousRows, totalRows) => {
      if (progress === undefined) {
        return false;
      }
      if (progress.everyRows !== undefined) {
        return crossedEveryRows(progress.everyRows, previousRows, totalRows);
      }
      return (
        // Timers can fire a bit early, the timer is the reference
        timerFired || performance.now() - lastProgressTime >= (intervalMs ?? 0)
      );
    },
    report: async (totalRows) => {
      reportedRows = totalRows;
      // Await any returned promise (async functions, but also regular
      // functions returning a promise) for backpressure and errors
      const returned = progress?.onProgress(
        collectProgress(totalRows)
      ) as unknown;
      if (returned instanceof Promise) {
        await returned;
      }
      // The next interval starts once the callback is done: a callback
      // slower than intervalMs must not make the next chunks tiny
      lastProgressTime = performance.now();
      arm();
    },
    hasUnreportedRows: (totalRows) =>
      progress !== undefined && reportedRows !== totalRows,
    stop: () => {
      clearTimeout(timer);
    },
  };
};
