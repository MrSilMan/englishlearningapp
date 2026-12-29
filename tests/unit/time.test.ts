import { describe, expect, it } from "vitest";
import { convertSchedule, formatSchedule } from "@/lib/schedule";
import { addDays, calendarDate, endOfDay, zonedTime } from "@/lib/time-zone";

describe("time zones", () => {
  it.each([
    ["Africa/Luanda", "2027-01-05T22:59:59.999Z"],
    ["America/Sao_Paulo", "2027-01-06T02:59:59.999Z"],
    ["Asia/Dili", "2027-01-05T14:59:59.999Z"],
  ])("ends the day at midnight in %s", (timeZone, expected) => {
    expect(endOfDay("2027-01-05", timeZone).toISOString()).toBe(expected);
  });

  it("follows daylight saving, also on the day the clocks change", () => {
    expect(zonedTime("2027-01-15", "19:00", "Europe/Lisbon").toISOString()).toBe("2027-01-15T19:00:00.000Z");
    expect(zonedTime("2027-07-15", "19:00", "Europe/Lisbon").toISOString()).toBe("2027-07-15T18:00:00.000Z");
    expect(zonedTime("2027-03-28", "19:00", "Europe/Lisbon").toISOString()).toBe("2027-03-28T18:00:00.000Z");
    expect(endOfDay("2027-10-31", "Europe/Lisbon").toISOString()).toBe("2027-10-31T23:59:59.999Z");
  });

  it("knows which day it is in each country", () => {
    const instant = new Date("2027-01-05T23:30:00Z");
    expect(calendarDate(instant, "Africa/Luanda")).toBe("2027-01-06");
    expect(calendarDate(instant, "America/Sao_Paulo")).toBe("2027-01-05");
    expect(addDays("2026-12-29", 7)).toBe("2027-01-05");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});

describe("class times on another country's clock", () => {
  const winter = new Date("2027-01-05T12:00:00Z");
  const summer = new Date("2027-07-05T12:00:00Z");
  const monday = [{ weekday: 1, start: "19:00", end: "20:30" }];

  it("changes the time, and the day when needed", () => {
    expect(convertSchedule(monday, "Africa/Luanda", "America/Sao_Paulo", winter)).toEqual([
      { weekday: 1, start: "15:00", end: "16:30" },
    ]);
    expect(convertSchedule(monday, "Africa/Luanda", "Asia/Dili", winter)).toEqual([
      { weekday: 2, start: "03:00", end: "04:30" },
    ]);
  });

  it("uses the difference that applies now", () => {
    expect(convertSchedule(monday, "Africa/Luanda", "Europe/Lisbon", winter)[0]?.start).toBe("18:00");
    expect(convertSchedule(monday, "Africa/Luanda", "Europe/Lisbon", summer)[0]?.start).toBe("19:00");
  });

  it("writes one lesson per line", () => {
    const lessons = [...monday, { weekday: 7, start: "09:00", end: "10:00" }];
    expect(formatSchedule(lessons, "pt-PT")).toBe("segunda-feira, 19:00–20:30\ndomingo, 09:00–10:00");
  });
});
