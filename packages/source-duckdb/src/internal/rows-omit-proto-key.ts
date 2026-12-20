/**
 * Whether assigning `row["__proto__"] = value` is ignored for a primitive
 * value, as in Node and Bun: the driver then creates no `__proto__` key in the
 * row objects. Deno creates a real own key instead.
 *
 * @internal
 */
export const rowsOmitProtoKey: boolean = (() => {
  const probe: Record<string, unknown> = {};
  // oxlint-disable-next-line no-proto, unicorn/no-immediate-mutation
  probe.__proto__ = 1;
  return Object.keys(probe).length === 0;
})();
