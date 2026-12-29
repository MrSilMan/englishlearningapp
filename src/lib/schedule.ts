import { addDays, calendarDate, zonedTime } from "./time-zone";

/** `weekday` is ISO: 1 is Monday, 7 is Sunday. Times are HH:MM. */
export type Lesson = { weekday: number; start: string; end: string };

const isoWeekday = (date: string) => new Date(`${date}T00:00Z`).getUTCDay() || 7;

export function weekdayName(weekday: number, locale: string): string {
  // 1 January 2024 was a Monday.
  const date = Date.UTC(2024, 0, weekday);
  return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(date);
}

/**
 * The same lessons on another country's clock. Uses the next lesson of each kind,
 * because the difference between two countries can change during the year.
 */
export function convertSchedule(lessons: Lesson[], from: string, to: string, now = new Date()): Lesson[] {
  if (from === to) return lessons;
  const today = calendarDate(now, from);
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: to, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return lessons.map((lesson) => {
    const date = addDays(today, (lesson.weekday - isoWeekday(today) + 7) % 7);
    const start = zonedTime(date, lesson.start, from);
    return {
      weekday: isoWeekday(calendarDate(start, to)),
      start: clock.format(start),
      end: clock.format(zonedTime(date, lesson.end, from)),
    };
  });
}

/** Writes one lesson per line. */
export function formatSchedule(lessons: Lesson[], locale: string): string {
  return lessons.map(({ weekday, start, end }) => `${weekdayName(weekday, locale)}, ${start}–${end}`).join("\n");
}
