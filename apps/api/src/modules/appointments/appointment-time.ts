/**
 * The appointment book's clock: hours as the clinic writes them, `HH:mm`,
 * and as minutes after midnight for arithmetic. Postgres returns a `time` as
 * `HH:mm:ss`; the seconds are always zero here and never shown.
 */

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)(?::00)?$/;

/** The minutes after midnight `HH:mm` (or `HH:mm:ss`) names, or `null` for anything else. */
export function clockMinutes(value: string): number | null {
  const match = CLOCK.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** `HH:mm` for minutes after midnight; 1440 is the midnight that ends the day. */
export function formatClock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** A visit ends by midnight: the book is kept a day at a time. */
export function endsByMidnight(start: number, minutes: number): boolean {
  return start + minutes <= 24 * 60;
}
