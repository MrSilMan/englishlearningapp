import type { Db } from "@/server/db/client";

export async function getDashboardCounts(db: Db) {
  const [activeStudents, openGroups, activePlans] = await Promise.all([
    db.student.count({ where: { status: "ACTIVE" } }),
    db.group.count({ where: { archivedAt: null } }),
    db.plan.count({ where: { active: true } }),
  ]);
  return { activeStudents, openGroups, activePlans };
}
