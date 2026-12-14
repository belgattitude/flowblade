const UNITS = [
  { unit: "d", ms: 86_400_000 },
  { unit: "h", ms: 3_600_000 },
  { unit: "m", ms: 60_000 },
  { unit: "s", ms: 1000 },
] as const;

/** A duration in milliseconds: 600000 -> "10m", 5400000 -> "1h 30m", 500 -> "500ms" */
export const formatDuration = (ms: number): string => {
  let remaining = Math.max(Math.round(ms), 0);
  if (remaining < 1000) {
    return `${remaining}ms`;
  }
  const parts: string[] = [];
  for (const { unit, ms: size } of UNITS) {
    const count = Math.floor(remaining / size);
    if (count > 0) {
      parts.push(`${count}${unit}`);
      remaining -= count * size;
    }
  }
  // two units are enough: 1d 2h, not 1d 2h 3m 4s
  return parts.slice(0, 2).join(" ");
};
