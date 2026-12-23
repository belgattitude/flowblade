import { describe, expect, it, vi } from "vitest";
import * as z from "zod";

import { Table } from "../objects/table.ts";
import {
  assertCacheOptions,
  createCacheKey,
  MaterializationCache,
  normalizeCacheOptions,
  parseDuration,
} from "./materialization-cache.ts";

const options = (ttl = 1000, tags: string[] = []) =>
  normalizeCacheOptions({ namespace: "ns", tags }, ttl);

const setup = () => {
  const dropped: string[] = [];
  const cache = new MaterializationCache<number>((table) => {
    dropped.push(table.tableName);
    return Promise.resolve();
  });
  let count = 0;
  const load = () => {
    const name = `t${++count}`;
    return Promise.resolve({ table: new Table(name), result: count });
  };
  return { cache, dropped, load, loads: () => count };
};

describe("parseDuration", () => {
  it("parses numbers and units", () => {
    expect(parseDuration(250)).toBe(250);
    expect(parseDuration("500ms")).toBe(500);
    expect(parseDuration("30s")).toBe(30_000);
    expect(parseDuration("10m")).toBe(600_000);
    expect(parseDuration("2h")).toBe(7_200_000);
    expect(parseDuration("1d")).toBe(86_400_000);
  });

  it("rejects invalid values", () => {
    expect(() => parseDuration(0)).toThrow("must be positive");
    expect(() => parseDuration("abc" as "1s")).toThrow("Invalid cache ttl");
  });
});

describe("normalizeCacheOptions", () => {
  it("needs a ttl from somewhere", () => {
    expect(() => normalizeCacheOptions({ namespace: "ns" }, undefined)).toThrow(
      "No cache ttl"
    );
    expect(normalizeCacheOptions({ namespace: "ns" }, "2s").ttlMs).toBe(2000);
  });

  it("validates the namespace and the ttl", () => {
    expect(() => assertCacheOptions({ namespace: " " })).toThrow("namespace");
    expect(() => assertCacheOptions({ namespace: "ns", ttl: 0 })).toThrow(
      "ttl"
    );
    expect(() => assertCacheOptions({ namespace: "ns" })).not.toThrow();
  });
});

describe("createCacheKey", () => {
  const base = {
    namespace: "a",
    sql: "select 1",
    parameters: [1],
    schema: z.object({ id: z.int32() }),
  };

  it("is stable and depends on every part", () => {
    expect(createCacheKey(base)).toBe(createCacheKey({ ...base }));

    const keys = new Set([
      createCacheKey(base),
      createCacheKey({ ...base, namespace: "b" }),
      createCacheKey({ ...base, sql: "select 2" }),
      createCacheKey({ ...base, parameters: [2] }),
      createCacheKey({ ...base, schema: z.object({ id: z.int64() }) }),
    ]);

    expect(keys.size).toBe(5);
  });

  it("always has 25 digits or lowercase letters", () => {
    for (let id = 0; id < 200; id++) {
      expect(createCacheKey({ ...base, parameters: [id] })).toMatch(
        /^[\da-z]{25}$/
      );
    }
  });

  it("depends on the structure of the schema, not on its instance", () => {
    const first = z.object({ id: z.int32(), name: z.string() });
    const same = z.object({ id: z.int32(), name: z.string() });
    const other = z.object({ id: z.int32(), name: z.string().nullable() });

    // the second call of an instance reads the memoized digest
    expect(createCacheKey({ ...base, schema: first })).toBe(
      createCacheKey({ ...base, schema: first })
    );
    expect(createCacheKey({ ...base, schema: first })).toBe(
      createCacheKey({ ...base, schema: same })
    );
    expect(createCacheKey({ ...base, schema: first })).not.toBe(
      createCacheKey({ ...base, schema: other })
    );
  });

  it("supports bigint parameters and non json schemas", () => {
    expect(() =>
      createCacheKey({
        ...base,
        parameters: [1n],
        schema: z.object({ d: z.date() }),
      })
    ).not.toThrow();
    expect(createCacheKey({ ...base, parameters: [1n] })).not.toBe(
      createCacheKey({ ...base, parameters: ["1n"] })
    );
  });

  it("rejects parameter objects whose database representation is not serializable", () => {
    class One {
      // oxlint-disable-next-line class-methods-use-this -- PostgreSQL calls this prototype method
      toPostgres() {
        return "1";
      }
    }
    class Two {
      // oxlint-disable-next-line class-methods-use-this -- PostgreSQL calls this prototype method
      toPostgres() {
        return "2";
      }
    }

    expect(() => createCacheKey({ ...base, parameters: [new One()] })).toThrow(
      /unsupported.*parameter/i
    );
    expect(() => createCacheKey({ ...base, parameters: [new Two()] })).toThrow(
      /unsupported.*parameter/i
    );
  });
});

describe("MaterializationCache", () => {
  it("doesn't shorten the expiry of an entry on a hit with a stricter ttl", async () => {
    vi.useFakeTimers();
    try {
      const { cache, load, loads } = setup();
      const first = await cache.acquire({
        key: "k",
        options: options(10_000),
        load,
      });
      cache.release(first.entry);
      const { expiresAt } = first.entry;
      vi.advanceTimersByTime(100);
      const hit = await cache.acquire({
        key: "k",
        options: options(500),
        maxAgeMs: 500,
        load,
      });

      expect(hit.hit).toBe(true);
      expect(hit.entry.expiresAt).toBe(expiresAt);

      cache.release(hit.entry);
      // the next caller still gets the table for the original ttl
      vi.advanceTimersByTime(2000);
      const later = await cache.acquire({
        key: "k",
        options: options(10_000),
        load,
      });

      expect(later.hit).toBe(true);
      expect(loads()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reuses a table only if loaded less than maxAgeMs ago", async () => {
    vi.useFakeTimers();
    try {
      const { cache, dropped, load, loads } = setup();
      const first = await cache.acquire({ key: "k", options: options(), load });
      cache.release(first.entry);
      vi.advanceTimersByTime(300);
      // not expired (ttl 1000), but older than what this run accepts
      const stricter = await cache.acquire({
        key: "k",
        options: options(5000),
        maxAgeMs: 200,
        load,
      });

      expect(stricter.hit).toBe(false);
      expect(loads()).toBe(2);
      // the table loaded by this run expires after its own ttl
      expect(stricter.entry.expiresAt - stricter.entry.loadedAt).toBe(5000);
      expect(dropped).toStrictEqual(["t1"]);

      cache.release(stricter.entry);
      // within the max age: served
      vi.advanceTimersByTime(100);
      const lenient = await cache.acquire({
        key: "k",
        options: options(),
        maxAgeMs: 200,
        load,
      });

      expect(lenient.hit).toBe(true);
      expect(loads()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shares a single load between concurrent runs", async () => {
    const { cache, load, loads } = setup();
    const results = await Promise.all([
      cache.acquire({ key: "k", options: options(), load }),
      cache.acquire({ key: "k", options: options(), load }),
      cache.acquire({ key: "k", options: options(), load }),
    ]);

    expect(loads()).toBe(1);
    expect(results.every((r) => r.entry === results[0]?.entry)).toBe(true);
    expect(results[0]?.entry.refs).toBe(3);
  });

  it("serves a fresh entry and reloads an expired one", async () => {
    vi.useFakeTimers();
    try {
      const { cache, dropped, load, loads } = setup();
      const first = await cache.acquire({ key: "k", options: options(), load });
      cache.release(first.entry);
      const second = await cache.acquire({
        key: "k",
        options: options(),
        load,
      });

      expect(second.hit).toBe(true);

      cache.release(second.entry);
      vi.advanceTimersByTime(1001);
      const third = await cache.acquire({ key: "k", options: options(), load });

      expect(third.hit).toBe(false);
      expect(loads()).toBe(2);
      // the replaced table was unused
      expect(dropped).toStrictEqual(["t1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("merges tags and enforces the stricter TTL of shared sources", async () => {
    vi.useFakeTimers();
    try {
      const { cache, load, loads } = setup();
      const first = await cache.acquire({
        key: "k",
        options: options(5000, ["tag-a"]),
        load,
      });
      cache.release(first.entry);

      vi.advanceTimersByTime(200);
      const stricter = await cache.acquire({
        key: "k",
        options: options(100, ["tag-b"]),
        load,
      });

      expect(stricter.hit).toBe(false);
      expect(loads()).toBe(2);
      expect(stricter.entry.tags).toStrictEqual(["tag-a", "tag-b"]);

      cache.release(stricter.entry);

      const shared = await cache.acquire({
        key: "k",
        options: options(5000, ["tag-c"]),
        load,
      });

      expect(shared.hit).toBe(true);
      expect(shared.entry.tags).toStrictEqual(["tag-a", "tag-b", "tag-c"]);

      cache.release(shared.entry);

      expect(cache.invalidate({ tags: ["tag-c"] })).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("merges tags and the shortest TTL of concurrent sources", async () => {
    vi.useFakeTimers();
    try {
      const { cache } = setup();
      const gate = Promise.withResolvers<undefined>();
      const load = async () => {
        await gate.promise;
        return { table: new Table("shared"), result: 1 };
      };
      const first = cache.acquire({
        key: "k",
        options: options(5000, ["tag-a"]),
        load,
      });
      const second = cache.acquire({
        key: "k",
        options: options(100, ["tag-b"]),
        load,
      });
      gate.resolve(undefined);
      const [a, b] = await Promise.all([first, second]);

      expect(a.entry).toBe(b.entry);
      expect(a.entry.tags).toStrictEqual(["tag-a", "tag-b"]);
      expect(a.entry.expiresAt - a.entry.loadedAt).toBe(100);

      cache.release(a.entry);
      cache.release(b.entry);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not serve a cache hit to an already-aborted call", async () => {
    const { cache, load } = setup();
    const first = await cache.acquire({ key: "k", options: options(), load });
    cache.release(first.entry);
    const controller = new AbortController();
    controller.abort(new Error("stop"));

    await expect(
      cache.acquire({
        key: "k",
        options: options(),
        load,
        signal: controller.signal,
      })
    ).rejects.toThrow("stop");
  });

  it("waits for cache drops already started by release or invalidation", async () => {
    const gate = Promise.withResolvers<undefined>();
    const cache = new MaterializationCache<number>(
      async () => await gate.promise
    );
    const acquired = await cache.acquire({
      key: "k",
      options: options(),
      load: async () => {
        return { table: new Table("t"), result: 1 };
      },
    });
    cache.release(acquired.entry);
    cache.invalidate({ namespace: "ns" });

    let cleared = false;
    const clearing = (async () => {
      await cache.clear();
      cleared = true;
    })();
    await Promise.resolve();

    expect(cleared).toBe(false);

    gate.resolve(undefined);
    await clearing;

    expect(cleared).toBe(true);
  });

  it("drops a replaced table once its last run is done", async () => {
    vi.useFakeTimers();
    try {
      const { cache, dropped, load } = setup();
      const inUse = await cache.acquire({ key: "k", options: options(), load });
      vi.advanceTimersByTime(1001);
      const fresh = await cache.acquire({ key: "k", options: options(), load });

      expect(dropped).toStrictEqual([]);

      cache.release(inUse.entry);

      expect(dropped).toStrictEqual(["t1"]);
      expect(fresh.entry.table.tableName).toBe("t2");
    } finally {
      vi.useRealTimers();
    }
  });

  it("invalidates by tags and namespace, never dropping a table in use", async () => {
    const { cache, dropped, load } = setup();
    const a = await cache.acquire({
      key: "a",
      options: options(1000, ["x"]),
      load,
    });
    const b = await cache.acquire({
      key: "b",
      options: options(1000, ["y"]),
      load,
    });
    cache.release(a.entry);

    expect(cache.invalidate({ tags: ["x"] })).toBe(1);
    expect(dropped).toStrictEqual(["t1"]);
    expect(cache.invalidate({ namespace: "ns" })).toBe(1);
    expect(dropped).toStrictEqual(["t1"]);

    cache.release(b.entry);

    expect(dropped).toStrictEqual(["t1", "t2"]);
    expect(cache.size).toBe(0);
    expect(() => cache.invalidate({})).toThrow("needs tags or a namespace");
  });

  describe("invalidation of a load in progress", () => {
    const slowLoad = (name: string) => {
      const gate = Promise.withResolvers<undefined>();
      const load = async () => {
        await gate.promise;
        return { table: new Table(name), result: 1 };
      };
      return { load, finish: () => gate.resolve(undefined) };
    };

    it("doesn't keep a load invalidated by tags while it was loading", async () => {
      const { cache, dropped, load } = setup();
      const slow = slowLoad("read_before_the_write");
      const loading = cache.acquire({
        key: "k",
        options: options(1000, ["users"]),
        load: slow.load,
      });

      // a write, then the invalidation: nothing is cached yet
      expect(cache.invalidate({ tags: ["users"] })).toBe(1);

      slow.finish();

      // the run that waited for it still gets its table
      const { entry } = await loading;

      expect(entry.table.tableName).toBe("read_before_the_write");
      expect(cache.size).toBe(0);
      expect(dropped).toStrictEqual([]);

      // dropped once the run is done, and the next run loads again
      cache.release(entry);

      expect(dropped).toStrictEqual(["read_before_the_write"]);

      const next = await cache.acquire({
        key: "k",
        options: options(1000, ["users"]),
        load,
      });

      expect(next.hit).toBe(false);
      expect(next.entry.table.tableName).toBe("t1");
      expect(cache.size).toBe(1);
    });

    it("also applies to the runs that joined the load", async () => {
      const { cache, dropped } = setup();
      const slow = slowLoad("shared");
      const opts = options(1000, ["users"]);
      const first = cache.acquire({ key: "k", options: opts, load: slow.load });
      const second = cache.acquire({
        key: "k",
        options: opts,
        load: slow.load,
      });
      cache.invalidate({ namespace: "ns" });
      slow.finish();
      const [a, b] = await Promise.all([first, second]);

      expect(a.entry).toBe(b.entry);

      cache.release(a.entry);

      expect(dropped).toStrictEqual([]);

      cache.release(b.entry);

      expect(dropped).toStrictEqual(["shared"]);
      expect(cache.size).toBe(0);
    });

    it("starts a new generation for calls after invalidation", async () => {
      const { cache, dropped } = setup();
      const old = slowLoad("old_snapshot");
      const first = cache.acquire({
        key: "k",
        options: options(1000, ["users"]),
        load: old.load,
      });

      expect(cache.invalidate({ tags: ["users"] })).toBe(1);

      const second = await cache.acquire({
        key: "k",
        options: options(1000, ["users"]),
        load: async () => {
          return { table: new Table("new_snapshot"), result: 2 };
        },
      });

      expect(second.entry.table.tableName).toBe("new_snapshot");

      old.finish();
      const firstResult = await first;

      expect(firstResult.entry.table.tableName).toBe("old_snapshot");
      expect(cache.entries()).toStrictEqual([second.entry]);

      cache.release(firstResult.entry);
      cache.release(second.entry);

      expect(dropped).toStrictEqual(["old_snapshot"]);
    });

    it("keeps a load that the invalidation doesn't match", async () => {
      const { cache } = setup();
      const slow = slowLoad("kept");
      const loading = cache.acquire({
        key: "k",
        options: options(1000, ["orders"]),
        load: slow.load,
      });

      expect(cache.invalidate({ tags: ["users"] })).toBe(0);
      expect(cache.invalidate({ namespace: "other" })).toBe(0);

      slow.finish();
      const { entry } = await loading;
      cache.release(entry);

      expect(cache.size).toBe(1);
    });

    it("invalidates a refresh when the previous entry matches its tags", async () => {
      vi.useFakeTimers();
      try {
        const { cache, dropped } = setup();
        const first = await cache.acquire({
          key: "k",
          options: options(10 * 60_000, ["users"]),
          load: async () => {
            return { table: new Table("old"), result: 1 };
          },
        });
        cache.release(first.entry);
        vi.setSystemTime(Date.now() + 2 * 60_000);

        const refresh = slowLoad("refresh");
        const loading = cache.acquire({
          key: "k",
          options: options(60_000, ["reports"]),
          maxAgeMs: 60_000,
          load: refresh.load,
        });

        expect(cache.invalidate({ tags: ["users"] })).toBe(2);

        refresh.finish();
        const { entry } = await loading;

        expect(cache.entries()).toStrictEqual([]);

        cache.release(entry);

        expect(dropped.toSorted()).toStrictEqual(["old", "refresh"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("doesn't keep a load finishing after clear()", async () => {
      const { cache, dropped } = setup();
      const slow = slowLoad("after_close");
      const loading = cache.acquire({
        key: "k",
        options: options(),
        load: slow.load,
      });
      const clearing = cache.clear();
      slow.finish();
      await clearing;
      const { entry } = await loading;

      expect(cache.size).toBe(0);

      cache.release(entry);

      expect(dropped).toStrictEqual(["after_close"]);
    });

    it("drops the table when every waiting run gave up", async () => {
      const { cache, dropped } = setup();
      const slow = slowLoad("abandoned");
      const controller = new AbortController();
      const loading = cache.acquire({
        key: "k",
        options: options(),
        load: slow.load,
        signal: controller.signal,
      });
      cache.invalidate({ namespace: "ns" });
      controller.abort(new Error("stop"));

      await expect(loading).rejects.toThrow("stop");

      slow.finish();
      await vi.waitFor(() => {
        expect(dropped).toStrictEqual(["abandoned"]);
      });
    });
  });

  it("doesn't cache a failed load", async () => {
    const { cache, load, loads } = setup();
    const failing = () => Promise.reject(new Error("boom"));

    await expect(
      Promise.all([
        cache.acquire({ key: "k", options: options(), load: failing }),
        cache.acquire({ key: "k", options: options(), load: failing }),
      ])
    ).rejects.toThrow("boom");
    expect(cache.size).toBe(0);

    await cache.acquire({ key: "k", options: options(), load });

    expect(loads()).toBe(1);
  });

  it("gives back the ref of a run aborted while waiting", async () => {
    const { cache, dropped } = setup();
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const slow = async () => {
      await promise;
      return { table: new Table("slow"), result: 1 };
    };
    const controller = new AbortController();
    const first = cache.acquire({ key: "k", options: options(), load: slow });
    const aborted = cache.acquire({
      key: "k",
      options: options(),
      load: slow,
      signal: controller.signal,
    });
    controller.abort(new Error("stop"));

    await expect(aborted).rejects.toThrow("stop");

    resolve(undefined);
    const { entry } = await first;
    await Promise.resolve();

    // the aborted run no longer holds the table
    expect(entry.refs).toBe(1);

    cache.release(entry);

    expect(dropped).toStrictEqual([]);

    await cache.clear();

    expect(dropped).toStrictEqual(["slow"]);
  });

  it("aborts the shared load when its last waiter gives up", async () => {
    const { cache } = setup();
    const caller = new AbortController();
    let loadSignal: AbortSignal | undefined;
    const load = (signal: AbortSignal) => {
      loadSignal = signal;
      const { promise, reject } = Promise.withResolvers<{
        table: Table;
        result: number;
      }>();
      signal.addEventListener("abort", () => reject(new Error("aborted")), {
        once: true,
      });
      return promise;
    };
    const waiting = cache.acquire({
      key: "k",
      options: options(),
      load,
      signal: caller.signal,
    });
    caller.abort(new Error("stop"));

    await expect(waiting).rejects.toThrow("stop");
    expect(loadSignal?.aborted).toBe(true);

    await cache.clear();
  });
});
