import type { PaymentMethod, PaymentStatus } from "@/generated/prisma/enums";
import { Prisma } from "@/generated/prisma/client";
import { addDays, zonedTime } from "@/lib/time-zone";
import type { Db, DbOrTx } from "@/server/db/client";
import { recordAudit } from "./audit";

export const PAYMENTS_PER_PAGE = 25;

export type PaymentFilters = {
  status?: PaymentStatus;
  method?: PaymentMethod;
  currency?: string;
  /** First and last date, as YYYY-MM-DD in the manager's time zone. */
  from?: string;
  to?: string;
};

/** When the money arrived. For the others, when the student started to pay. */
const paymentDate = Prisma.sql`COALESCE(p."paidAt", p."createdAt")`;
/** The columns store UTC without a time zone, and this cast keeps the UTC time as it is written. */
const startOf = (date: string, timeZone: string) => Prisma.sql`${zonedTime(date, "00:00", timeZone).toISOString()}::timestamp`;

/** One condition for the list, its totals and the file, so they always agree. */
function buildWhere({ status, method, currency, from, to }: PaymentFilters, timeZone: string): Prisma.Sql {
  const conditions = [Prisma.sql`TRUE`];
  if (status) conditions.push(Prisma.sql`p."status" = ${status}::"PaymentStatus"`);
  if (method) conditions.push(Prisma.sql`p."method" = ${method}::"PaymentMethod"`);
  if (currency) conditions.push(Prisma.sql`p."currency" = ${currency}`);
  if (from) conditions.push(Prisma.sql`${paymentDate} >= ${startOf(from, timeZone)}`);
  if (to) conditions.push(Prisma.sql`${paymentDate} < ${startOf(addDays(to, 1), timeZone)}`);
  return Prisma.join(conditions, " AND ");
}

export type MoneyReceived = { currency: string; amount: number; count: number };

/** Confirmed payments that were not refunded. Each currency has its own total: they are never added together. */
export async function sumReceived(db: DbOrTx, filters: PaymentFilters, timeZone: string): Promise<MoneyReceived[]> {
  const rows = await db.$queryRaw<{ currency: string; amount: string; count: number }[]>`
    SELECT p."currency", sum(p."amount")::text AS "amount", count(*)::int AS "count"
    FROM "Payment" p WHERE ${buildWhere(filters, timeZone)} AND p."status" = 'SUCCEEDED'
    GROUP BY p."currency" ORDER BY p."currency"`;
  return rows.map(({ amount, ...row }) => ({ ...row, amount: Number(amount) }));
}

const details = {
  id: true,
  amount: true,
  currency: true,
  method: true,
  status: true,
  reviewReason: true,
  reviewedAt: true,
  providerPaymentId: true,
  createdAt: true,
  paidAt: true,
  subscription: {
    select: {
      student: { select: { id: true, name: true, status: true } },
      group: { select: { name: true } },
      plan: { select: { name: true } },
    },
  },
} satisfies Prisma.PaymentSelect;

/** Reads the payments with these IDs, in the same order. */
async function readPayments(db: DbOrTx, ids: { id: string }[]) {
  const rows = await db.payment.findMany({ where: { id: { in: ids.map(({ id }) => id) } }, select: details });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap(({ id }) => {
    const row = byId.get(id);
    if (!row) return [];
    const { subscription, reviewReason, reviewedAt, ...payment } = row;
    return [
      {
        ...payment,
        date: payment.paidAt ?? payment.createdAt,
        needsReview: reviewReason !== null && reviewedAt === null,
        student: subscription.student,
        groupName: subscription.group.name,
        planName: subscription.plan.name,
      },
    ];
  });
}
export type ReportedPayment = Awaited<ReturnType<typeof readPayments>>[number];

/** Newest first. */
export async function listPayments(db: DbOrTx, filters: PaymentFilters, timeZone: string, requestedPage = 1) {
  const where = buildWhere(filters, timeZone);
  const [counted] = await db.$queryRaw<{ total: number }[]>`
    SELECT count(*)::int AS "total" FROM "Payment" p WHERE ${where}`;
  const total = counted?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAYMENTS_PER_PAGE));
  const page = Math.min(Math.max(1, requestedPage), pages);
  const ids = await db.$queryRaw<{ id: string }[]>`
    SELECT p."id" FROM "Payment" p WHERE ${where}
    ORDER BY ${paymentDate} DESC, p."id" DESC
    LIMIT ${PAYMENTS_PER_PAGE} OFFSET ${(page - 1) * PAYMENTS_PER_PAGE}`;
  return { payments: await readPayments(db, ids), total, page, pages };
}

const EXPORT_BATCH = 1000;

/** Every payment that matches, for a file. */
export async function exportPayments(db: Db, actorId: string, filters: PaymentFilters, timeZone: string) {
  const ids = await db.$queryRaw<{ id: string }[]>`
    SELECT p."id" FROM "Payment" p WHERE ${buildWhere(filters, timeZone)}
    ORDER BY ${paymentDate} DESC, p."id" DESC`;
  const payments: ReportedPayment[] = [];
  // In batches, because a query accepts a limited number of values.
  for (let start = 0; start < ids.length; start += EXPORT_BATCH) {
    payments.push(...(await readPayments(db, ids.slice(start, start + EXPORT_BATCH))));
  }
  const metadata = { ...filters, count: payments.length };
  await recordAudit(db, { actorId, action: "payments.exported", entity: "Payment", entityId: "list", metadata });
  return payments;
}
