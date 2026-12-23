import { setTimeout as sleep } from "node:timers/promises";

import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { describe, expect, it, vi } from "vitest";

import { runOnConnection, trackOpenStream } from "./run-on-connection.ts";

const createConnection = () => {
  const interrupt = vi.fn<() => void>();
  return {
    interrupt,
    connection: { interrupt } as unknown as DuckDBConnection,
  };
};

describe(runOnConnection, () => {
  it("should send the interrupt again until the query ends, then stop", async () => {
    const { connection, interrupt } = createConnection();
    const ended = Promise.withResolvers<string>();
    // like DuckDB: ignores the interrupts received before the query starts
    interrupt.mockImplementation(() => {
      if (interrupt.mock.calls.length === 30) {
        ended.resolve("interrupted");
      }
    });
    const controller = new AbortController();
    const pending = runOnConnection(
      connection,
      controller.signal,
      async () => await ended.promise
    );
    await Promise.resolve();
    controller.abort(new Error("stop"));

    await expect(pending).resolves.toBe("interrupted");

    await runOnConnection(connection, undefined, async () => {
      await sleep(50);
    });

    // not the next query
    expect(interrupt).toHaveBeenCalledTimes(30);
  });

  it("should not run when aborted just after the call, and free the connection", async () => {
    const { connection } = createConnection();
    const controller = new AbortController();
    const reason = new Error("stop");
    const fn = vi.fn<() => Promise<void>>();
    const pending = runOnConnection(connection, controller.signal, fn);
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(fn).not.toHaveBeenCalled();
    await expect(
      runOnConnection(connection, undefined, async () => "next")
    ).resolves.toBe("next");
  });

  it("should give up waiting for its turn, without interrupting", async () => {
    const { connection, interrupt } = createConnection();
    const running = Promise.withResolvers<string>();
    const first = runOnConnection(
      connection,
      undefined,
      async () => await running.promise
    );
    const controller = new AbortController();
    const reason = new Error("stop");
    const fn = vi.fn<() => Promise<void>>();
    const waiting = runOnConnection(connection, controller.signal, fn);
    controller.abort(reason);

    await expect(waiting).rejects.toBe(reason);
    expect(interrupt).not.toHaveBeenCalled();
    expect(fn).not.toHaveBeenCalled();

    running.resolve("done");

    await expect(first).resolves.toBe("done");
  });

  it("should wait for the end of an open stream to interrupt another call", async () => {
    const { connection, interrupt } = createConnection();
    const untrack = trackOpenStream(connection, { isStreaming: true });
    const ended = Promise.withResolvers<string>();
    interrupt.mockImplementation(() => {
      ended.resolve("interrupted");
    });
    const controller = new AbortController();
    const pending = runOnConnection(
      connection,
      controller.signal,
      async () => await ended.promise
    );
    await Promise.resolve();
    controller.abort(new Error("stop"));
    await sleep(50);

    expect(interrupt).not.toHaveBeenCalled();

    // sent before the end of the stream, it can run now
    untrack();

    await expect(pending).resolves.toBe("interrupted");
  });

  it("should refuse a call that would wait for itself", async () => {
    const instance = await DuckDBInstance.create();
    const conn = await instance.connect();
    const other = await instance.connect();
    const select = (connection: DuckDBConnection) =>
      runOnConnection(connection, undefined, () => connection.run("SELECT 1"));

    await expect(
      runOnConnection(conn, undefined, () => select(conn))
    ).rejects.toThrow("wait for itself forever");
    // another connection, and the next calls
    await expect(
      runOnConnection(conn, undefined, () => select(other))
    ).resolves.toBeDefined();
    await expect(select(conn)).resolves.toBeDefined();
  });
});
