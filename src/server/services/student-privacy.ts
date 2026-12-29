import { amountToDecimal } from "@/lib/money";
import type { Db } from "@/server/db/client";
import { lockStudents } from "@/server/db/locks";
import { recordAudit } from "./audit";

/** Everything stored about one student, for when they ask for a copy. */
export async function exportStudent(db: Db, actorId: string, id: string) {
  const student = await db.student.findUnique({
    where: { id },
    select: {
      name: true,
      phone: true,
      email: true,
      country: true,
      locale: true,
      timeZone: true,
      status: true,
      createdAt: true,
      memberships: {
        select: { joinedAt: true, leftAt: true, group: { select: { name: true } } },
        orderBy: { joinedAt: "asc" },
      },
      links: {
        select: {
          type: true,
          status: true,
          prefillName: true,
          prefillPhone: true,
          prefillCountry: true,
          confirmedName: true,
          confirmedEmail: true,
          confirmedCountry: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      },
      subscriptions: {
        select: {
          plan: { select: { name: true } },
          group: { select: { name: true } },
          amount: true,
          currency: true,
          renewalMode: true,
          status: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          createdAt: true,
          canceledAt: true,
          payments: {
            select: { amount: true, currency: true, method: true, status: true, createdAt: true, paidAt: true },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!student) return null;
  await recordAudit(db, { actorId, action: "student.exported", entity: "Student", entityId: id });

  const { memberships, links, subscriptions, ...details } = student;
  return {
    exportedAt: new Date(),
    student: details,
    groups: memberships.map(({ group, ...membership }) => ({ name: group.name, ...membership })),
    links,
    subscriptions: subscriptions.map(({ plan, group, payments, ...subscription }) => ({
      plan: plan.name,
      group: group.name,
      ...subscription,
      amount: amountToDecimal(subscription.amount, subscription.currency),
      payments: payments.map((payment) => ({
        ...payment,
        amount: amountToDecimal(payment.amount, payment.currency),
      })),
    })),
  };
}

export type AnonymiseResult = "ok" | "notFound" | "studentNotInactive";

/** Removes personal details for good. Payments stay, because the accounts need them. */
export async function anonymiseStudent(db: Db, actorId: string, id: string): Promise<AnonymiseResult> {
  return db.$transaction(async (tx) => {
    const [student] = await lockStudents(tx, [id]);
    if (!student) return "notFound";
    if (student.status !== "INACTIVE") return "studentNotInactive";

    const { phone } = await tx.student.findUniqueOrThrow({ where: { id }, select: { phone: true } });
    await tx.student.update({
      where: { id },
      data: { name: "—", phone: null, email: null, stripeCustomerId: null, status: "ANONYMISED" },
    });
    // A link can hold the same person's details without being connected to the student record.
    await tx.paymentLink.updateMany({
      where: { OR: [{ studentId: id }, ...(phone ? [{ prefillPhone: phone }] : [])] },
      data: {
        prefillName: null,
        prefillPhone: null,
        prefillCountry: null,
        confirmedName: null,
        confirmedEmail: null,
        confirmedCountry: null,
      },
    });
    await tx.studentAccessToken.deleteMany({ where: { studentId: id } });
    await tx.studentSession.deleteMany({ where: { studentId: id } });
    await recordAudit(tx, { actorId, action: "student.anonymised", entity: "Student", entityId: id });
    return "ok";
  });
}
