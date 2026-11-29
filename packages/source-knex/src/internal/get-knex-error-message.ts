const toSafeString = (value: unknown): string => {
  try {
    return String(value);
  } catch {
    // ie: Object.create(null) has no toString
    return "Unknown error";
  }
};

/**
 * Return the message of an error thrown by Knex or its driver.
 *
 * Some drivers (ie: mssql / tedious) can throw an array of errors.
 */
export const getKnexErrorMessage = (error: unknown): string => {
  if (Array.isArray(error)) {
    return error
      .map((e) => (e instanceof Error ? e.message : toSafeString(e)))
      .join("; ");
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Unknown error";
};
