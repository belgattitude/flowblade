/**
 * Return a caught value as an Error (the value itself when it is one).
 */
export const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));
