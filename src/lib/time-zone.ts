/** How far a time zone is ahead of UTC at one moment, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const wallClock = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wallClock - Math.floor(instant / 1000) * 1000;
}

/** The moment when clocks in `timeZone` show this date and time. */
export function zonedTime(date: string, time: string, timeZone: string): Date {
  const wallClock = Date.parse(`${date}T${time}Z`);
  // The offset can change with daylight saving, so it is checked again at the first answer.
  const guess = wallClock - offsetAt(wallClock, timeZone);
  return new Date(wallClock - offsetAt(guess, timeZone));
}

/** The date and time on clocks in `timeZone`, as YYYY-MM-DDTHH:MM:SS. */
export function wallClockTime(instant: Date, timeZone: string): string {
  return new Date(instant.getTime() + offsetAt(instant.getTime(), timeZone)).toISOString().slice(0, 19);
}

/** The date on the calendar in `timeZone`, as YYYY-MM-DD. */
export function calendarDate(instant: Date, timeZone: string): string {
  return wallClockTime(instant, timeZone).slice(0, 10);
}

/** The first and last date of the month that contains a YYYY-MM-DD date. */
export function monthOf(date: string): { from: string; to: string } {
  const [year, month] = date.split("-").map(Number) as [number, number];
  return { from: `${date.slice(0, 7)}-01`, to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Adds months to a moment and keeps the clock time in `timeZone`. The answer falls on `day`,
 * or on the last day of a month that is shorter.
 */
export function addMonths(instant: Date, months: number, day: number, timeZone: string): Date {
  const local = new Date(instant.getTime() + offsetAt(instant.getTime(), timeZone));
  const [year, month] = [local.getUTCFullYear(), local.getUTCMonth() + months];
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const date = new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10);
  return zonedTime(date, local.toISOString().slice(11, 23), timeZone);
}

/** Last millisecond of a date in `timeZone`. */
export function endOfDay(date: string, timeZone: string): Date {
  return new Date(zonedTime(addDays(date, 1), "00:00", timeZone).getTime() - 1);
}
