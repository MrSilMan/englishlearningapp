import { describe, expect, it } from "vitest";
import { addMonths } from "@/lib/time-zone";
import { firstPeriod, renewalPeriod } from "@/server/services/periods";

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

describe("the time a renewal covers", () => {
  const due = new Date("2027-03-15T10:00:00Z");
  const current = { currentEnd: due, anchorDay: 15, interval: "MONTH", timeZone: "Africa/Luanda" } as const;
  const renew = (paidAt: string, changes = {}) => renewalPeriod({ ...current, ...changes }, new Date(paidAt), 3);

  it.each([
    ["5 days early", "2027-03-10T10:00:00Z"],
    ["on the due date", "2027-03-15T10:00:00Z"],
    ["at the end of the grace period", "2027-03-18T10:00:00Z"],
  ])("continues from the due date when paid %s", (_name, paidAt) => {
    expect(renew(paidAt)).toEqual({ start: due, end: new Date("2027-04-15T10:00:00Z"), anchorDay: 15 });
  });

  it("starts on the day of the payment after the grace period, and keeps that day from then on", () => {
    expect(renew("2027-03-18T10:00:01Z")).toEqual({
      start: new Date("2027-03-18T10:00:01Z"),
      end: new Date("2027-04-18T10:00:01Z"),
      anchorDay: 18,
    });
  });

  it("goes back to the 31st after a short month", () => {
    const end = renewalPeriod({ ...current, currentEnd: new Date("2027-02-28T10:00:00Z"), anchorDay: 31 }, new Date("2027-02-25T10:00:00Z"), 3);
    expect(end).toMatchObject({ end: new Date("2027-03-31T10:00:00Z"), anchorDay: 31 });
  });

  it("uses the due date's own day when none was saved, and covers the plan's interval", () => {
    expect(renew("2027-03-12T10:00:00Z", { anchorDay: null, interval: "QUARTER" })).toMatchObject({ end: new Date("2027-06-15T10:00:00Z"), anchorDay: 15 });
    expect(renew("2027-03-12T10:00:00Z", { interval: "YEAR" }).end).toEqual(new Date("2028-03-15T10:00:00Z"));
  });

  it("never ends before the current period, whenever it is paid", () => {
    for (let day = -40; day <= 60; day++) {
      const paidAt = new Date(due.getTime() + day * 86_400_000);
      const { start, end } = renewalPeriod(current, paidAt, 3);
      expect(end.getTime(), `day ${day}`).toBeGreaterThan(due.getTime());
      expect(start.getTime(), `day ${day}`).toBeGreaterThanOrEqual(due.getTime());
    }
  });
});
