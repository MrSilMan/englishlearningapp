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

/** The date on the calendar in `timeZone`, as YYYY-MM-DD. */
export function calendarDate(instant: Date, timeZone: string): string {
  return new Date(instant.getTime() + offsetAt(instant.getTime(), timeZone)).toISOString().slice(0, 10);
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Last millisecond of a date in `timeZone`. */
export function endOfDay(date: string, timeZone: string): Date {
  return new Date(zonedTime(addDays(date, 1), "00:00", timeZone).getTime() - 1);
}
