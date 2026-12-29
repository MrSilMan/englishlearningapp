import type { Db } from "@/server/db/client";

export async function getDashboardCounts(db: Db) {
  const [activeStudents, openGroups, activePlans] = await Promise.all([
    // Overdue students are not counted here, the same as in the student list.
    db.student.count({ where: { status: "ACTIVE", subscriptions: { none: { status: "PAST_DUE" } } } }),
    db.group.count({ where: { archivedAt: null } }),
    db.plan.count({ where: { active: true } }),
  ]);
  return { activeStudents, openGroups, activePlans };
}
