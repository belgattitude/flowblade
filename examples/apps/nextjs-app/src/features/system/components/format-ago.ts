const UNITS = [
  { unit: "day", seconds: 86_400 },
  { unit: "hour", seconds: 3600 },
  { unit: "minute", seconds: 60 },
] as const satisfies readonly {
  unit: Intl.RelativeTimeFormatUnit;
  seconds: number;
}[];

/**
 * A duration in seconds as a past time: 5400 -> "1 hour ago", or "1h ago"
 * with the narrow style (en)
 */
export const formatAgo = (
  seconds: number,
  locale = "en",
  style: Intl.RelativeTimeFormatStyle = "long"
): string => {
  const format = new Intl.RelativeTimeFormat(locale, {
    numeric: "always",
    style,
  });
  for (const { unit, seconds: size } of UNITS) {
    if (seconds >= size) {
      // Floor: up for 1h59 is still "1 hour ago"
      return format.format(-Math.floor(seconds / size), unit);
    }
  }
  return format.format(-Math.floor(Math.max(seconds, 0)), "second");
};
