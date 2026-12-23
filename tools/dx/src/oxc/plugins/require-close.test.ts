import { RuleTester } from "oxlint/plugins-dev";
import { describe, expect, it } from "vitest";

import { requireClose } from "./require-close.ts";

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});

const accepted = [
  {
    name: "await using",
    code: "const run = async () => { await using cross = new CrossQuery({}); await cross.query(); };",
  },
  {
    name: "closed in a finally",
    code: "const run = async () => { const cross = new CrossQuery({}); try { await cross.query(); } finally { await cross.close(); } };",
  },
  {
    name: "a statement built before the try",
    code: "const run = async () => { const cross = new CrossQuery({}); const statement = cross.queryBuilder.with({}); try { await cross.query(statement); } finally { await cross.close(); } };",
  },
  {
    name: "a function called in the try",
    code: "const run = async () => { const cross = new CrossQuery({}); const load = async () => await cross.query(); try { await load(); } finally { await cross.close(); } };",
  },
  {
    name: "outside of a function",
    code: "export const cross = new CrossQuery({});",
  },
  {
    name: "a class field",
    code: "class Users { cross = new CrossQuery({}); }",
  },
  {
    name: "returned to the caller",
    code: "const create = () => { const cross = new CrossQuery({}); return cross; };",
  },
  {
    name: "shared by the app",
    code: 'const run = async () => { const cross = getOrCreateCrossQuery("main", {}); await cross.query(); };',
  },
  {
    name: "another class",
    code: "const run = () => { const map = new Map(); const { size } = new Set(); let other; return [map, size, other]; };",
  },
];

const reported = [
  {
    name: "never closed",
    code: "const run = async () => { const cross = new CrossQuery({}); await cross.query(); };",
  },
  {
    name: "in a method",
    code: "class Users { async load() { let cross = new CrossQuery({}); await cross.query(); } }",
  },
  {
    name: "not closed when the query throws",
    code: "async function run() { const cross = new CrossQuery({}); await cross.query(); await cross.close(); }",
  },
  {
    name: "used before the try",
    code: "const run = async () => { const cross = new CrossQuery({}); await cross.query(); try { console.log(1); } finally { await cross.close(); } };",
  },
  {
    name: "close isn't called in the finally",
    code: "const run = async () => { const cross = new CrossQuery({}); try { await cross.query(); } finally { console.log(cross.close); } };",
  },
  {
    name: "closed in the try, not in the finally",
    code: "const run = async () => { const cross = new CrossQuery({}); try { await cross.query(); await cross.close(); } finally { console.log(1); } };",
  },
];

describe("require-close", () => {
  // `run()` throws when the result isn't the expected one
  it.each(accepted)("accepts: $name", ({ code }) => {
    expect(() => {
      tester.run("require-close", requireClose, { valid: [code], invalid: [] });
    }).not.toThrow();
  });

  it.each(reported)("reports: $name", ({ code }) => {
    const message =
      "Use `await using cross = new CrossQuery()`, or call `cross.close()` in a `finally`.";

    expect(() => {
      tester.run("require-close", requireClose, {
        valid: [],
        invalid: [{ code, errors: [{ message }] }],
      });
    }).not.toThrow();
  });
});
