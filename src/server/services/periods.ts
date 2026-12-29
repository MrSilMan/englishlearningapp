import type { PlanInterval } from "@/generated/prisma/enums";
import { addMonths, calendarDate } from "@/lib/time-zone";
import { daysAfter } from "./billing-policy";

const MONTHS: Record<PlanInterval, number> = { MONTH: 1, QUARTER: 3, YEAR: 12 };

/**
 * The time a first payment covers when the provider does not renew by itself. `anchorDay` is saved with
 * the subscription: someone who starts on 31 January pays until 28 February, and then until 31 March.
 */
export function firstPeriod(paidAt: Date, interval: PlanInterval, timeZone: string) {
  const anchorDay = Number(calendarDate(paidAt, timeZone).slice(-2));
  return { start: paidAt, end: addMonths(paidAt, MONTHS[interval], anchorDay, timeZone), anchorDay };
}

type CurrentPeriod = { currentEnd: Date; anchorDay: number | null; interval: PlanInterval; timeZone: string };

/**
 * The time a renewal covers. Paying early or during the grace period continues from the due date, so
 * nobody loses or gains days. Paying later starts again on the day of the payment.
 */
export function renewalPeriod({ currentEnd, anchorDay, interval, timeZone }: CurrentPeriod, paidAt: Date, graceDays: number) {
  if (paidAt > daysAfter(currentEnd, graceDays)) return firstPeriod(paidAt, interval, timeZone);
  const day = anchorDay ?? Number(calendarDate(currentEnd, timeZone).slice(-2));
  return { start: currentEnd, end: addMonths(currentEnd, MONTHS[interval], day, timeZone), anchorDay: day };
}
