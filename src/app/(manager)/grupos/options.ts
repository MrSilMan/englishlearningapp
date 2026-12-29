import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { COUNTRY_CODES, MARKETS } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import type { Lesson } from "@/server/services/groups";

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

/** Names of the ISO weekdays: 1 is Monday. */
async function weekdayNames() {
  const format = await getFormatter();
  // 1 January 2024 was a Monday.
  return new Map(
    WEEKDAYS.map((day) => [day, format.dateTime(new Date(Date.UTC(2024, 0, day)), { weekday: "long", timeZone: "UTC" })]),
  );
}

/** Lists for the group form. Built on the server, so the names are the same in every browser. */
export async function groupFormOptions() {
  const [weekdays, locale] = await Promise.all([weekdayNames(), getLocale()]);
  const countries = countryNames(locale);
  return {
    weekdays: [...weekdays].map(([value, label]) => ({ value: String(value), label })),
    timeZones: COUNTRY_CODES.map((code) => ({ value: MARKETS[code].timeZone, label: countries[code] })),
  };
}

/** Writes one lesson per line. */
export async function getScheduleFormatter() {
  const [weekdays, t] = await Promise.all([weekdayNames(), getTranslations("groups")]);
  return (schedule: Lesson[]) =>
    schedule.map(({ weekday, start, end }) => `${weekdays.get(weekday)}, ${start}–${end}`).join("\n") ||
    t("noSchedule");
}
