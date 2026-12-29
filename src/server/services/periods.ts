import type { PlanInterval } from "@/generated/prisma/enums";
import { addMonths, calendarDate } from "@/lib/time-zone";

const MONTHS: Record<PlanInterval, number> = { MONTH: 1, QUARTER: 3, YEAR: 12 };

/**
 * The time a first payment covers when the provider does not renew by itself. `anchorDay` is saved with
 * the subscription: someone who starts on 31 January pays until 28 February, and then until 31 March.
 */
export function firstPeriod(paidAt: Date, interval: PlanInterval, timeZone: string) {
  const anchorDay = Number(calendarDate(paidAt, timeZone).slice(-2));
  return { start: paidAt, end: addMonths(paidAt, MONTHS[interval], anchorDay, timeZone), anchorDay };
}
