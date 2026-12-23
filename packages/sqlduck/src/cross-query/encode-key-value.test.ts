import { describe, expect, it } from "vitest";

import { encodeKeyValue } from "./encode-key-value.ts";

describe("encodeKeyValue", () => {
  it("has a fixed format, the same in all the runtimes", () => {
    expect(
      encodeKeyValue([
        'a"b',
        1,
        1.5,
        -0,
        Number.NaN,
        2n,
        true,
        null,
        undefined,
        new Date(0),
        Buffer.from("é"),
        [1, ["x"]],
        { id: 1, "a:b": [] },
      ])
    ).toBe(
      String.raw`["a\"b",1,1.5,-0,NaN,2n,true,null,undefined,date:0,buffer:c3a9,[1,["x"]],{"id":1,"a:b":[]}]`
    );
  });

  it("is different for each value", () => {
    const values = [
      1,
      "1",
      1n,
      "1n",
      true,
      "true",
      null,
      "null",
      undefined,
      "undefined",
      0,
      -0,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "",
      [],
      {},
      [""],
      [[]],
      ["a", "b"],
      ["a,b"],
      ['a","b'],
      [["a"], "b"],
      ["a", ["b"]],
      { a: 1 },
      { a: "1" },
      { a: undefined },
      { "a:1": 1 },
      new Date(0),
      new Date(1),
      new Date(Number.NaN),
      "date:0",
      Buffer.from("a"),
      Buffer.from(""),
      "buffer:61",
      "é",
      "e\u0301",
      "\uD83D",
      "\uDE00",
      "\uD83D\uDE00",
    ];

    expect(new Set(values.map((value) => encodeKeyValue(value))).size).toBe(
      values.length
    );
  });

  it("doesn't depend on how a number is stored", () => {
    // V8 keeps an array that had a decimal as an array of doubles
    const doubles = [1.5];
    doubles[0] = 1;

    expect(encodeKeyValue(doubles)).toBe(encodeKeyValue([1]));
  });

  it("reads the holes of an array as undefined", () => {
    const holes: unknown[] = [];
    holes[1] = 1;

    expect(encodeKeyValue(holes)).toBe("[undefined,1]");
  });
});
