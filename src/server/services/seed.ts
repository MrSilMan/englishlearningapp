import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { MARKETS } from "@/config/markets";
import { MANAGER_ROLE, MIN_PASSWORD_LENGTH } from "@/server/auth/auth";
import type { Db } from "@/server/db/client";
import { recordAudit } from "./audit";

export const seedManagerSchema = z.object({
  SEED_MANAGER_NAME: z.string().trim().min(1),
  SEED_MANAGER_EMAIL: z.email().toLowerCase(),
  SEED_MANAGER_PASSWORD: z.string().min(MIN_PASSWORD_LENGTH).max(128),
});

export type SeedManager = z.infer<typeof seedManagerSchema>;

/** Creates the manager once. An existing password changes only when `resetPassword` is set. */
export async function seedManager(db: Db, input: SeedManager, options: { resetPassword?: boolean } = {}) {
  const { SEED_MANAGER_NAME: name, SEED_MANAGER_EMAIL: email, SEED_MANAGER_PASSWORD: password } = input;
  const existing = await db.user.findUnique({ where: { email } });
  if (existing && !options.resetPassword) return "unchanged" as const;

  const passwordHash = await hashPassword(password);
  return db.$transaction(async (tx) => {
    if (existing) {
      await tx.account.updateMany({
        where: { userId: existing.id, providerId: "credential" },
        data: { password: passwordHash },
      });
      // Anyone signed in with the old password is signed out.
      await tx.session.deleteMany({ where: { userId: existing.id } });
      await recordAudit(tx, {
        actorId: null,
        action: "manager.password_reset",
        entity: "User",
        entityId: existing.id,
      });
      return "password reset" as const;
    }
    const user = await tx.user.create({ data: { name, email, emailVerified: true, role: MANAGER_ROLE } });
    await tx.account.create({
      data: { userId: user.id, accountId: user.id, providerId: "credential", password: passwordHash },
    });
    await recordAudit(tx, { actorId: null, action: "manager.created", entity: "User", entityId: user.id });
    return "created" as const;
  });
}

const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000);

/** Sample data for development. Amounts are examples in the smallest currency unit. */
export async function seedDemoData(db: Db) {
  if ((await db.group.count()) > 0 || (await db.plan.count()) > 0) return "unchanged" as const;

  await db.$transaction(async (tx) => {
    const group = await tx.group.create({
      data: {
        name: "Inglês A1 – Noite",
        description: "Turma para iniciantes.",
        level: "A1",
        schedule: [
          { weekday: 1, start: "19:00", end: "20:00" },
          { weekday: 3, start: "19:00", end: "20:00" },
        ],
        timeZone: MARKETS.AO.timeZone,
        teacherName: "Professora Exemplo",
        capacity: 12,
      },
    });
    await tx.group.create({
      data: {
        name: "Inglês B1 – Sábado",
        level: "B1",
        schedule: [{ weekday: 6, start: "10:00", end: "12:00" }],
        timeZone: MARKETS.AO.timeZone,
        teacherName: "Professor Exemplo",
      },
    });
    const plan = await tx.plan.create({
      data: {
        name: "Plano mensal",
        interval: "MONTH",
        prices: {
          create: [
            { country: null, currency: "EUR", amount: 25_00 },
            { country: "AO", currency: "AOA", amount: 20_000_00 },
            { country: "BR", currency: "BRL", amount: 120_00 },
          ],
        },
      },
    });

    // One student who is up to date and one who is late with this month's payment.
    const people = [
      { name: "Aluna Exemplo", phone: "+244900000001", email: "aluna@example.com", dueInDays: 20 },
      { name: "João Exemplo", phone: "+244900000002", email: "joao@example.com", dueInDays: -10 },
    ];
    for (const { dueInDays, ...person } of people) {
      const { locale, timeZone } = MARKETS.AO;
      const student = await tx.student.create({
        data: {
          ...person,
          country: "AO",
          locale,
          timeZone,
          status: "ACTIVE",
          memberships: { create: { groupId: group.id } },
        },
      });
      const money = { amount: 20_000_00, currency: "AOA" };
      const paidAt = daysFromNow(dueInDays - 30);
      await tx.subscription.create({
        data: {
          ...money,
          studentId: student.id,
          planId: plan.id,
          groupId: group.id,
          renewalMode: "MANUAL",
          status: dueInDays < 0 ? "PAST_DUE" : "ACTIVE",
          currentPeriodStart: paidAt,
          currentPeriodEnd: daysFromNow(dueInDays),
          payments: {
            create: [paidAt, daysFromNow(dueInDays - 60)].map((date) => ({
              ...money,
              provider: "MULTICAIXA_EXPRESS",
              method: "MULTICAIXA_EXPRESS",
              status: "SUCCEEDED",
              createdAt: date,
              paidAt: date,
            })),
          },
        },
      });
    }
  });
  return "created" as const;
}
