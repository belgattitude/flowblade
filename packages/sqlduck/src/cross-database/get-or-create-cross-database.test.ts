import { afterEach, describe, expect, it, vi } from "vitest";

import { CrossDatabase } from "./cross-database.ts";
import {
  deleteCrossDatabase,
  getOrCreateCrossDatabase,
} from "./get-or-create-cross-database.ts";

const REGISTRY = Symbol.for("@flowblade/sqlduck/cross-database/registry");

// the constructor only keeps the connection, it isn't used here
const params = { duckdb: {} as never };

describe("getOrCreateCrossDatabase", () => {
  const keys: string[] = [];
  const key = (name: string) => {
    const unique = `${name}-${Math.random().toString(36).slice(2)}`;
    keys.push(unique);
    return unique;
  };

  afterEach(() => {
    for (const k of keys.splice(0)) {
      deleteCrossDatabase(k);
    }
  });

  it("creates a CrossDatabase and gives it back for the same key", () => {
    const k = key("main");

    const first = getOrCreateCrossDatabase(k, params);
    const second = getOrCreateCrossDatabase(k, params);

    expect(first).toBeInstanceOf(CrossDatabase);
    expect(second).toBe(first);
  });

  it("keeps one instance per key", () => {
    const a = getOrCreateCrossDatabase(key("a"), params);
    const b = getOrCreateCrossDatabase(key("b"), params);

    expect(a).not.toBe(b);
  });

  it("ignores the params once created", () => {
    const k = key("main");
    const first = getOrCreateCrossDatabase(k, {
      ...params,
      cache: { ttl: "1m" },
    });

    // would throw if it was validated: invalid ttl
    const second = getOrCreateCrossDatabase(k, {
      ...params,
      cache: { ttl: "invalid" as never },
    });

    expect(second).toBe(first);
  });

  it("saves the instances in globalThis, shared by the copies of the module", async () => {
    const k = key("shared");
    const instance = getOrCreateCrossDatabase(k, params);

    const registry = (
      globalThis as unknown as { [REGISTRY]?: Map<string, CrossDatabase> }
    )[REGISTRY];
    expect(registry?.get(k)).toBe(instance);

    // another copy of the module (ie: a second bundle) gets the same instance
    vi.resetModules();
    const copy = await import("./get-or-create-cross-database.ts");
    expect(copy.getOrCreateCrossDatabase).not.toBe(getOrCreateCrossDatabase);
    expect(copy.getOrCreateCrossDatabase(k, params)).toBe(instance);
  });

  it("forgets an instance with deleteCrossDatabase", () => {
    const k = key("main");
    const first = getOrCreateCrossDatabase(k, params);

    expect(deleteCrossDatabase(k)).toBe(true);
    expect(deleteCrossDatabase(k)).toBe(false);
    expect(getOrCreateCrossDatabase(k, params)).not.toBe(first);
  });

  it("rejects an empty key", () => {
    expect(() => getOrCreateCrossDatabase("", params)).toThrow(/key/);
    expect(() => getOrCreateCrossDatabase("  ", params)).toThrow(/key/);
  });
});
