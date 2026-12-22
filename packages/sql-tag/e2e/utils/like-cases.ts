import type { LikeOptions } from "../../src";

export const names = [
  "Ada",
  "ADA",
  "50%",
  "500",
  "a_b",
  "aXb",
  "a!b",
  "a!%b",
  "[ab]",
  "a]",
  "back\\slash",
  "back\\%",
];

const texts = [
  "Ada",
  "50%",
  "_",
  "!",
  "!%",
  "\\",
  "\\%",
  "%",
  "[ab]",
  "[",
  "]",
];

const matchers = {
  contains: (name: string, text: string) => name.includes(text),
  startsWith: (name: string, text: string) => name.startsWith(text),
  endsWith: (name: string, text: string) => name.endsWith(text),
};

/**
 * Searches of `sql.like`, with the names found by the JavaScript methods.
 */
export const likeCases = texts.flatMap((text) =>
  Object.entries(matchers).map(([method, matches]) => {
    return {
      label: `${method} ${text}`,
      options: { [method]: text } as unknown as LikeOptions,
      expected: names.filter((name) => matches(name, text)),
      expectedIgnoreCase: names.filter((name) =>
        matches(name.toLowerCase(), text.toLowerCase())
      ),
    };
  })
);
