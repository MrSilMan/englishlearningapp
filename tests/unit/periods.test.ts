import { describe, expect, it } from "vitest";
import { addMonths } from "@/lib/time-zone";
import { firstPeriod } from "@/server/services/periods";

describe("the time a payment covers", () => {
  it.each([
    ["MONTH", "2027-02-15T10:00:00.000Z"],
    ["QUARTER", "2027-04-15T10:00:00.000Z"],
    ["YEAR", "2028-01-15T10:00:00.000Z"],
  ] as const)("is one %s", (interval, end) => {
    const paidAt = new Date("2027-01-15T10:00:00Z");
    expect(firstPeriod(paidAt, interval, "Africa/Luanda")).toEqual({ start: paidAt, end: new Date(end), anchorDay: 15 });
  });

  it("ends on the last day of a shorter month, and goes back to the 31st afterwards", () => {
    const start = new Date("2027-01-31T10:00:00Z");
    const { end, anchorDay } = firstPeriod(start, "MONTH", "Africa/Luanda");
    expect(end.toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addMonths(end, 1, anchorDay, "Africa/Luanda").toISOString()).toBe("2027-03-31T10:00:00.000Z");
    expect(firstPeriod(new Date("2028-01-31T10:00:00Z"), "MONTH", "Africa/Luanda").end.toISOString()).toBe("2028-02-29T10:00:00.000Z");
    expect(firstPeriod(new Date("2028-02-29T10:00:00Z"), "YEAR", "Africa/Luanda").end.toISOString()).toBe("2029-02-28T10:00:00.000Z");
  });

  it("uses the student's calendar and keeps the clock time when daylight saving changes", () => {
    // 31 January at 22:30 in São Paulo.
    expect(firstPeriod(new Date("2027-02-01T01:30:00Z"), "MONTH", "America/Sao_Paulo")).toMatchObject({
      anchorDay: 31,
      end: new Date("2027-03-01T01:30:00Z"),
    });
    // 12:00 in Lisbon, before and after the clocks change.
    expect(firstPeriod(new Date("2027-03-15T12:00:00Z"), "MONTH", "Europe/Lisbon").end.toISOString()).toBe("2027-04-15T11:00:00.000Z");
  });
});
