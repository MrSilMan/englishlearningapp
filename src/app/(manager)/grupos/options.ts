import { getLocale, getTranslations } from "next-intl/server";
import { COUNTRY_CODES, MARKETS } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatSchedule, weekdayName, type Lesson } from "@/lib/schedule";

/** Lists for the group form. Built on the server, so the names are the same in every browser. */
export async function groupFormOptions() {
  const locale = await getLocale();
  const countries = countryNames(locale);
  return {
    weekdays: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ value: String(day), label: weekdayName(day, locale) })),
    timeZones: COUNTRY_CODES.map((code) => ({ value: MARKETS[code].timeZone, label: countries[code] })),
  };
}

export async function getScheduleFormatter() {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("groups")]);
  return (schedule: Lesson[]) => formatSchedule(schedule, locale) || t("noSchedule");
}
