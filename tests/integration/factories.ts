import { randomInt } from "node:crypto";
import { getDb } from "@/server/db/client";
import type { Prisma } from "@/generated/prisma/client";

const db = getDb();

export async function createManager() {
  return (await db.user.create({ data: { name: "Manager", email: `m${randomInt(1e12)}@example.com` } })).id;
}

export function createGroupRow(data: Partial<Prisma.GroupCreateInput> = {}) {
  return db.group.create({
    data: { name: "Group", level: "A1", schedule: [], timeZone: "Africa/Luanda", teacherName: "Teacher", ...data },
  });
}

export function createStudentRow(data: Partial<Prisma.StudentCreateInput> = {}, groupId?: string) {
  return db.student.create({
    data: {
      name: "Student",
      phone: `+2449${randomInt(1e7, 1e8)}`,
      email: "student@example.com",
      country: "AO",
      locale: "pt-PT",
      timeZone: "Africa/Luanda",
      status: "ACTIVE",
      ...data,
      ...(groupId ? { memberships: { create: { groupId } } } : {}),
    },
  });
}

export function createSubscriptionRow(
  ids: { studentId: string; groupId: string; planId: string },
  data: Partial<Prisma.SubscriptionUncheckedCreateInput> = {},
) {
  return db.subscription.create({
    data: { ...ids, amount: 2_000_000, currency: "AOA", renewalMode: "MANUAL", status: "ACTIVE", ...data },
  });
}

export function createPlanRow() {
  return db.plan.create({ data: { name: "Plan" } });
}

export async function groupsOf(studentId: string) {
  const rows = await db.groupMembership.findMany({ where: { studentId, leftAt: null } });
  return rows.map(({ groupId }) => groupId);
}

/** A plan with a price in euros, one for Angola and none for Brazil. */
export function createPricedPlan() {
  return db.plan.create({
    data: {
      name: "Plan",
      prices: {
        create: [
          { country: null, currency: "EUR", amount: 2500 },
          { country: "AO", currency: "AOA", amount: 2_000_000 },
        ],
      },
    },
  });
}
