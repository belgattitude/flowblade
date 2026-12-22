import { afterEach, describe, expect, it, vi } from "vitest";

import { CrossQuery } from "./cross-query.ts";
import {
  deleteCrossQuery,
  getOrCreateCrossQuery,
} from "./get-or-create-cross-query.ts";

const REGISTRY = Symbol.for("@flowblade/sqlduck/cross-query/registry");

// a datasource that is never queried here
const createDuckdb = () => (
  { hasOwnConnection: () => false } as never
);
const params = { duckdb: createDuckdb() };

describe("getOrCreateCrossQuery", () => {
  const keys: string[] = [];
  const key = (name: string) => {
    const unique = `${name}-${Math.random().toString(36).slice(2)}`;
    keys.push(unique);
    return unique;
  };

  afterEach(() => {
    for (const k of keys.splice(0)) {
      deleteCrossQuery(k);
    }
  });

  it("creates a CrossQuery and gives it back for the same key", () => {
    const k = key("main");

    const first = getOrCreateCrossQuery(k, params);
    const second = getOrCreateCrossQuery(k, params);

    expect(first).toBeInstanceOf(CrossQuery);
    expect(second).toBe(first);
  });

  it("keeps one instance per key", () => {
    const a = getOrCreateCrossQuery(key("a"), params);
    const b = getOrCreateCrossQuery(key("b"), params);

    expect(a).not.toBe(b);
  });

  it("ignores the params once created", () => {
    const k = key("main");
    const first = getOrCreateCrossQuery(k, {
      ...params,
      cache: { ttl: "1m" },
    });

    // would throw if it was validated: invalid ttl
    const second = getOrCreateCrossQuery(k, {
      ...params,
      cache: { ttl: "invalid" as never },
    });

    expect(second).toBe(first);
  });

  it("saves the instances in globalThis, shared by the copies of the module", async () => {
    const k = key("shared");
    const instance = getOrCreateCrossQuery(k, params);

    const registry = (
      globalThis as unknown as {
        [REGISTRY]?: Map<string, { cross: CrossQuery }>;
      }
    )[REGISTRY];

    expect(registry?.get(k)?.cross).toBe(instance);

    // another copy of the module (ie: a second bundle) gets the same instance
    vi.resetModules();
    const copy = await import("./get-or-create-cross-query.ts");

    expect(copy.getOrCreateCrossQuery).not.toBe(getOrCreateCrossQuery);
    expect(copy.getOrCreateCrossQuery(k, params)).toBe(instance);
  });

  describe("duckdb mismatch", () => {
    const createLogger = () => {
      return {
        warn: vi.fn<(message: string, properties?: unknown) => void>(),
      };
    };

    it("warns once when called with another duckdb, and keeps the instance", () => {
      const k = key("main");
      const logger = createLogger();
      const first = getOrCreateCrossQuery(k, params);
      const other = { duckdb: createDuckdb(), logger: logger as never };

      const second = getOrCreateCrossQuery(k, other);
      getOrCreateCrossQuery(k, other);

      expect(second).toBe(first);
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining("another duckdb"),
        { key: k }
      );
    });

    it("doesn't warn for the same duckdb", () => {
      const k = key("main");
      const logger = createLogger();
      getOrCreateCrossQuery(k, params);

      getOrCreateCrossQuery(k, { ...params, logger: logger as never });

      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("warns again for yet another duckdb", () => {
      const k = key("main");
      const logger = createLogger();
      getOrCreateCrossQuery(k, params);

      for (let i = 0; i < 2; i++) {
        getOrCreateCrossQuery(k, {
          duckdb: createDuckdb(),
          logger: logger as never,
        });
      }

      expect(logger.warn).toHaveBeenCalledTimes(2);
    });
  });

  it("calls onCreate once, when the instance is created", () => {
    const k = key("main");
    const onCreate = vi.fn<(key: string, params: unknown) => void>();
    const first = { ...params, cache: { ttl: "1m" as const } };

    const a = getOrCreateCrossQuery(k, first, { onCreate });
    const b = getOrCreateCrossQuery(k, params, { onCreate });

    expect(b).toBe(a);
    expect(onCreate).toHaveBeenCalledExactlyOnceWith(k, first);
  });

  it("doesn't call onCreate nor save the instance when creating fails", () => {
    const k = key("invalid");
    const onCreate = vi.fn<(key: string, params: unknown) => void>();

    expect(() => {
      getOrCreateCrossQuery(
        k,
        { ...params, cache: { ttl: "invalid" as never } },
        { onCreate }
      );
    }).toThrow(/Invalid cache ttl/);
    expect(onCreate).not.toHaveBeenCalled();
    expect(deleteCrossQuery(k)).toBe(false);
  });

  it("forgets an instance with deleteCrossQuery", () => {
    const k = key("main");
    const first = getOrCreateCrossQuery(k, params);

    expect(deleteCrossQuery(k)).toBe(true);
    expect(deleteCrossQuery(k)).toBe(false);
    expect(getOrCreateCrossQuery(k, params)).not.toBe(first);
  });

  it("rejects an empty key", () => {
    expect(() => getOrCreateCrossQuery("", params)).toThrow(/key/);
    expect(() => getOrCreateCrossQuery("  ", params)).toThrow(/key/);
  });
});
