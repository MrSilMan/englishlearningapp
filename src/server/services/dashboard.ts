import { calendarDate, monthOf } from "@/lib/time-zone";
import type { Db } from "@/server/db/client";
import { countUnpaidLinks } from "./links";
import { sumReceived } from "./payment-reports";

/** The figures on the dashboard. The month is the current one in the manager's time zone. */
export async function getDashboard(db: Db, timeZone: string, now = new Date()) {
  const month = monthOf(calendarDate(now, timeZone));
  const isOverdue = { status: "PAST_DUE" as const };
  const [activeStudents, overdueStudents, unpaidLinks, received] = await Promise.all([
    // Counted the same way as in the student list: an overdue student is not also an active one.
    db.student.count({ where: { status: "ACTIVE", subscriptions: { none: isOverdue } } }),
    db.student.count({ where: { status: "ACTIVE", subscriptions: { some: isOverdue } } }),
    countUnpaidLinks(db, now),
    sumReceived(db, month, timeZone),
  ]);
  return { activeStudents, overdueStudents, unpaidLinks, received, month };
}
