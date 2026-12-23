import { isError } from "./brand";

/**
 * The error, or one of its causes, matching `predicate`.
 */
export const findInCauses = (
  error: unknown,
  predicate: (error: unknown) => boolean
): unknown => {
  let current = error;
  // bounded: causes can be cyclic
  for (let depth = 0; depth < 5 && current !== undefined; depth++) {
    if (predicate(current)) {
      return current;
    }
    current = isError(current) ? current.cause : undefined;
  }
  return undefined;
};
