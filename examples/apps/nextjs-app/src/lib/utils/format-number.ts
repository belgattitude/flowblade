import { MIntl } from "@httpx/memo-intl";

/**
 * Numbers are written the French way across the app: 1 334 289, 66,7. Dates
 * and month names follow the UI language instead (English)
 */
export const NUMBER_LOCALE = "fr-FR";

/** A number in NUMBER_LOCALE (1 334 289); the formatter is cached per options */
export const formatNumber = (
  value: number,
  options?: Intl.NumberFormatOptions
): string => MIntl.NumberFormat(NUMBER_LOCALE, options).format(value);
