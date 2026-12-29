import { z } from "zod";
import { COUNTRY_CODES, MARKETS, type CountryCode } from "@/config/markets";
import { Prisma } from "@/generated/prisma/client";
import { parsePhone } from "@/lib/phone";
import { studentState, type StudentState } from "@/lib/student-state";
import { fieldError, requiredText } from "@/lib/validation";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockStudents } from "@/server/db/locks";
import { logger } from "@/server/logging/logger";
import { findProvider, type Providers } from "@/server/payments/registry";
import { recordAudit } from "./audit";

export const STUDENTS_PER_PAGE = 25;

export type StudentFilters = {
  search?: string;
  groupId?: string;
  country?: CountryCode;
  state?: StudentState;
};

/** Lower case without accents, so "joao" finds "João". */
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const plainName = Prisma.sql`lower(regexp_replace(normalize(s."name", NFD), '[\\u0300-\\u036f]', '', 'g'))`;

const isOverdue = Prisma.sql`EXISTS (
  SELECT 1 FROM "Subscription" sub WHERE sub."studentId" = s."id" AND sub."status" = 'PAST_DUE')`;

const STATE_CONDITIONS: Record<StudentState, Prisma.Sql> = {
  ACTIVE: Prisma.sql`s."status" = 'ACTIVE' AND NOT ${isOverdue}`,
  PAST_DUE: Prisma.sql`s."status" = 'ACTIVE' AND ${isOverdue}`,
  PENDING: Prisma.sql`s."status" = 'PENDING'`,
  INACTIVE: Prisma.sql`s."status" = 'INACTIVE'`,
  ANONYMISED: Prisma.sql`s."status" = 'ANONYMISED'`,
};

function buildWhere({ search, groupId, country, state }: StudentFilters): Prisma.Sql {
  // Anonymised students appear only when asked for.
  const conditions = [state ? STATE_CONDITIONS[state] : Prisma.sql`s."status" <> 'ANONYMISED'`];
  if (country) conditions.push(Prisma.sql`s."country" = ${country}`);
  if (groupId) {
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "GroupMembership" m
      WHERE m."studentId" = s."id" AND m."groupId" = ${groupId} AND m."leftAt" IS NULL)`);
  }
  const term = plain(search?.trim() ?? "");
  if (term) {
    const matches = [
      Prisma.sql`strpos(${plainName}, ${term}) > 0`,
      Prisma.sql`strpos(lower(s."email"), ${term}) > 0`,
    ];
    const digits = term.replace(/\D/g, "");
    if (digits.length >= 3) matches.push(Prisma.sql`strpos(s."phone", ${digits}) > 0`);
    conditions.push(Prisma.sql`(${Prisma.join(matches, " OR ")})`);
  }
  return Prisma.join(conditions, " AND ");
}

export async function listStudents(db: DbOrTx, filters: StudentFilters, requestedPage = 1) {
  const where = buildWhere(filters);
  const [counted] = await db.$queryRaw<{ total: number }[]>`
    SELECT count(*)::int AS "total" FROM "Student" s WHERE ${where}`;
  const total = counted?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / STUDENTS_PER_PAGE));
  const page = Math.min(Math.max(1, requestedPage), pages);

  const ids = await db.$queryRaw<{ id: string }[]>`
    SELECT s."id" FROM "Student" s WHERE ${where}
    ORDER BY ${plainName}, s."id"
    LIMIT ${STUDENTS_PER_PAGE} OFFSET ${(page - 1) * STUDENTS_PER_PAGE}`;
  const rows = await db.student.findMany({
    where: { id: { in: ids.map(({ id }) => id) } },
    select: {
      id: true,
      name: true,
      phone: true,
      country: true,
      status: true,
      memberships: {
        where: { leftAt: null },
        select: { group: { select: { id: true, name: true } } },
        orderBy: { joinedAt: "asc" },
      },
      subscriptions: { where: { status: "PAST_DUE" }, select: { id: true }, take: 1 },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const students = ids.flatMap(({ id }) => {
    const row = byId.get(id);
    if (!row) return [];
    const { memberships, subscriptions, status, ...student } = row;
    return {
      ...student,
      state: studentState(status, subscriptions.length > 0),
      groups: memberships.map(({ group }) => group),
    };
  });
  return { students, total, page, pages };
}

export async function getStudent(db: DbOrTx, id: string) {
  const student = await db.student.findUnique({
    where: { id },
    include: {
      memberships: {
        where: { leftAt: null },
        select: { group: { select: { id: true, name: true } } },
        orderBy: { joinedAt: "asc" },
      },
      subscriptions: {
        include: {
          plan: { select: { name: true, interval: true } },
          group: { select: { name: true } },
          payments: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      },
    },
  });
  if (!student) return null;
  const { memberships, subscriptions, ...details } = student;
  return {
    ...details,
    state: studentState(
      student.status,
      subscriptions.some(({ status }) => status === "PAST_DUE"),
    ),
    groups: memberships.map(({ group }) => group),
    subscriptions,
    payments: subscriptions
      .flatMap(({ payments, plan }) => payments.map((payment) => ({ ...payment, planName: plan.name })))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
  };
}

export const studentSchema = z
  .object({
    name: requiredText(120),
    country: z.enum(COUNTRY_CODES),
    phone: z.string().trim().min(1, fieldError("required")).max(40, fieldError("phone")),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, fieldError("required"))
      .pipe(z.email(fieldError("email")).max(254, fieldError("tooLong"))),
  })
  .transform((student, context) => {
    const phone = parsePhone(student.phone, student.country);
    if (phone) return { ...student, phone };
    context.addIssue({ code: "custom", path: ["phone"], message: fieldError("phone") });
    return z.NEVER;
  });
export type StudentInput = z.output<typeof studentSchema>;

export type UpdateStudentResult = "ok" | "notFound" | "phoneTaken";

export async function updateStudent(
  db: Db,
  actorId: string,
  id: string,
  input: StudentInput,
): Promise<UpdateStudentResult> {
  try {
    return await db.$transaction(async (tx) => {
      const [current] = await lockStudents(tx, [id]);
      if (!current || current.status === "ANONYMISED") return "notFound";
      // The language and time zone follow the country.
      const { locale, timeZone } = MARKETS[input.country];
      await tx.student.update({
        where: { id },
        data: { ...input, ...(current.country !== input.country ? { locale, timeZone } : {}) },
      });
      await recordAudit(tx, { actorId, action: "student.updated", entity: "Student", entityId: id });
      return "ok";
    });
  } catch (error) {
    // The phone number is the only unique value this can change.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "phoneTaken";
    throw error;
  }
}

export type DeactivateResult = "ok" | "notFound" | "studentNotActive" | "automaticRenewal";

/**
 * Ends everything the student has here: groups, subscriptions and unpaid links.
 * Automatic renewals stop at the provider first. If that fails nothing changes, so a card is never
 * charged for someone who has left.
 */
export async function deactivateStudent(
  db: Db,
  providers: Providers,
  actorId: string,
  id: string,
): Promise<DeactivateResult> {
  const live = { studentId: id, status: { in: ["ACTIVE", "PAST_DUE"] } } satisfies Prisma.SubscriptionWhereInput;
  const automatic = await db.subscription.findMany({
    where: { ...live, renewalMode: "AUTOMATIC" },
    select: { id: true, providerSubscriptionId: true, payments: { where: { paidAt: { not: null } }, select: { provider: true }, take: 1 } },
  });
  const stopped: string[] = [];
  for (const { id: subscriptionId, providerSubscriptionId, payments } of automatic) {
    const provider = payments[0] && findProvider(providers, payments[0].provider);
    if (!provider || !providerSubscriptionId) return "automaticRenewal";
    try {
      await provider.cancelSubscription(providerSubscriptionId);
    } catch (error) {
      logger.error("Could not cancel a renewal", { subscriptionId, error });
      return "automaticRenewal";
    }
    stopped.push(subscriptionId);
  }

  return db.$transaction(async (tx) => {
    const [student] = await lockStudents(tx, [id]);
    if (!student) return "notFound";
    // The provider's own message about the cancellation can arrive before this point.
    const justEnded = student.status === "INACTIVE" && stopped.length > 0;
    if (student.status !== "ACTIVE" && student.status !== "PENDING" && !justEnded) return "studentNotActive";
    const renewing = await tx.subscription.count({
      where: { ...live, renewalMode: "AUTOMATIC", id: { notIn: stopped } },
    });
    if (renewing > 0) return "automaticRenewal";

    const now = new Date();
    await tx.subscription.updateMany({ where: live, data: { status: "CANCELED", canceledAt: now } });
    await tx.groupMembership.updateMany({ where: { studentId: id, leftAt: null }, data: { leftAt: now } });
    await tx.paymentLink.updateMany({
      where: { studentId: id, status: { in: ["PENDING", "OPENED"] } },
      data: { status: "REVOKED" },
    });
    await tx.student.update({ where: { id }, data: { status: "INACTIVE" } });
    await recordAudit(tx, { actorId, action: "student.deactivated", entity: "Student", entityId: id });
    return "ok";
  });
}
