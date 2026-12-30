import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { getDashboard } from "@/server/services/dashboard";
import { listLinks } from "@/server/services/links";
import { exportPayments, listPayments, PAYMENTS_PER_PAGE, sumReceived } from "@/server/services/payment-reports";
import { listStudents } from "@/server/services/students";
import { createGroupRow, createManager, createPlanRow, createStudentRow, createSubscriptionRow } from "./factories";

const db = getDb();
/** One hour ahead of UTC all year. */
const LUANDA = "Africa/Luanda";
const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };

let ids: { studentId: string; groupId: string; planId: string };
let subscriptionId: string;

beforeEach(async () => {
  await db.$executeRaw`TRUNCATE "Student", "PaymentLink", "AuditLog" CASCADE`;
  const [group, plan] = [await createGroupRow(), await createPlanRow()];
  ids = { studentId: (await createStudentRow({ name: "Ana" })).id, groupId: group.id, planId: plan.id };
  subscriptionId = (await createSubscriptionRow(ids)).id;
});
afterAll(() => getPool().end());

type Data = Partial<Prisma.PaymentUncheckedCreateInput>;
/** A confirmed payment in kwanzas, unless told otherwise. */
const pay = async (paidAt: string | null, data: Data = {}) => {
  const { id } = await db.payment.create({
    data: {
      subscriptionId,
      amount: 2_000_000,
      currency: "AOA",
      provider: "MULTICAIXA_EXPRESS",
      method: "MULTICAIXA_EXPRESS",
      status: "SUCCEEDED",
      paidAt,
      ...data,
    },
  });
  return id;
};
const listed = async (...args: [Parameters<typeof listPayments>[1], number?]) =>
  (await listPayments(db, args[0], LUANDA, args[1])).payments.map(({ id }) => id);

describe("payment list", () => {
  it("uses the days on the manager's clock, with both dates included", async () => {
    await pay("2026-11-30T22:59:59.999Z");
    const first = await pay("2026-11-30T23:00:00.000Z");
    const last = await pay("2026-12-31T22:59:59.999Z");
    await pay("2026-12-31T23:00:00.000Z");
    expect(await listed(DECEMBER)).toEqual([last, first]);

    // The answer does not depend on the time zone of the database server.
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'America/Sao_Paulo'`;
      expect(await sumReceived(tx, DECEMBER, LUANDA)).toEqual([{ currency: "AOA", amount: 4_000_000, count: 2 }]);
    });
  });

  it("filters by state, method and currency, and sorts attempts by when they started", async () => {
    const card = await pay("2026-12-10T10:00:00Z", { method: "CARD", provider: "STRIPE", currency: "EUR", amount: 2500 });
    const pix = await pay("2026-12-12T10:00:00Z", { method: "PIX", provider: "STRIPE", currency: "BRL", amount: 12_000 });
    const attempt = await pay(null, { status: "EXPIRED", createdAt: "2026-12-11T10:00:00Z" });
    expect(await listed({})).toEqual([pix, attempt, card]);
    expect(await listed({ status: "EXPIRED" })).toEqual([attempt]);
    expect(await listed({ method: "PIX" })).toEqual([pix]);
    expect(await listed({ currency: "EUR", ...DECEMBER })).toEqual([card]);
    expect(await listed({ currency: "EUR", method: "PIX" })).toEqual([]);
  });

  it("goes through every payment once, even when many have the same time", async () => {
    await db.payment.createMany({
      data: Array.from({ length: PAYMENTS_PER_PAGE + 3 }, () => ({
        subscriptionId,
        amount: 100,
        currency: "EUR",
        provider: "STRIPE" as const,
        method: "CARD" as const,
        paidAt: "2026-12-10T10:00:00Z",
      })),
    });
    const pages = [await listed({}, 1), await listed({}, 2)];
    expect(pages.map((page) => page.length)).toEqual([PAYMENTS_PER_PAGE, 3]);
    expect(new Set(pages.flat()).size).toBe(PAYMENTS_PER_PAGE + 3);
    expect(await listPayments(db, {}, LUANDA, 99)).toMatchObject({ page: 2, pages: 2, total: PAYMENTS_PER_PAGE + 3 });
  });

  it("exports the same payments and records who did it, without personal details", async () => {
    const actor = await createManager();
    const [paid] = [await pay("2026-12-10T10:00:00Z", { providerPaymentId: "ref-1", reviewReason: "GROUP_FULL" })];
    await pay("2026-10-10T10:00:00Z");
    const exported = await exportPayments(db, actor, DECEMBER, LUANDA);
    expect(exported).toMatchObject([
      { id: paid, needsReview: true, providerPaymentId: "ref-1", groupName: "Group", planName: "Plan", student: { name: "Ana" } },
    ]);
    const [entry, ...others] = await db.auditLog.findMany();
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ actorId: actor, action: "payments.exported", metadata: { ...DECEMBER, count: 1 } });
  });
});

describe("money received", () => {
  it("keeps currencies apart and counts only confirmed payments", async () => {
    // Together these are more than a PostgreSQL integer can hold.
    await pay("2026-12-01T10:00:00Z", { amount: 2_000_000_000 });
    await pay("2026-12-02T10:00:00Z", { amount: 2_000_000_001 });
    await pay("2026-12-03T10:00:00Z", { amount: 2500, currency: "EUR", reviewReason: "DUPLICATE_PAYMENT" });
    for (const status of ["REFUNDED", "FAILED", "PENDING", "PROCESSING", "EXPIRED"] as const) {
      await pay(status === "REFUNDED" ? "2026-12-04T10:00:00Z" : null, { status, currency: "BRL", createdAt: "2026-12-04T10:00:00Z" });
    }
    expect(await sumReceived(db, DECEMBER, LUANDA)).toEqual([
      { currency: "AOA", amount: 4_000_000_001, count: 2 },
      { currency: "EUR", amount: 2500, count: 1 },
    ]);
    expect(await sumReceived(db, { ...DECEMBER, status: "FAILED" }, LUANDA)).toEqual([]);
  });
});

describe("dashboard", () => {
  it("shows the money of the current month on the manager's clock", async () => {
    await pay("2026-12-31T23:30:00Z", { amount: 100 });
    await pay("2026-12-31T22:30:00Z", { amount: 7 });
    const at = (now: string) => getDashboard(db, LUANDA, new Date(now));
    expect(await at("2026-12-31T22:45:00Z")).toMatchObject({ month: DECEMBER, received: [{ currency: "AOA", amount: 7 }] });
    // In Luanda it is already January.
    expect(await at("2026-12-31T23:45:00Z")).toMatchObject({
      month: { from: "2027-01-01", to: "2027-01-31" },
      received: [{ currency: "AOA", amount: 100 }],
    });
    expect((await at("2027-02-10T12:00:00Z")).received).toEqual([]);
  });

  it("shows the same numbers as the lists it opens", async () => {
    // Ana has one subscription in order and one overdue: she is overdue, and is counted once.
    await createSubscriptionRow(ids, { status: "PAST_DUE" });
    await createSubscriptionRow(ids, { status: "PAST_DUE" });
    const inOrder = await createStudentRow({ name: "Rui" });
    await createSubscriptionRow({ ...ids, studentId: inOrder.id });
    await createStudentRow({ name: "Eva", status: "PENDING" });
    const left = await createStudentRow({ name: "Zé", status: "INACTIVE" });
    await createSubscriptionRow({ ...ids, studentId: left.id }, { status: "EXPIRED" });

    const [soon, before] = [new Date(Date.now() + 86_400_000), new Date(Date.now() - 1000)];
    const { groupId, planId } = ids;
    const link = { type: "ENROLMENT" as const, groupId, planId, expiresAt: soon };
    await db.paymentLink.createMany({
      data: [
        link,
        { ...link, status: "OPENED" },
        { ...link, expiresAt: before },
        { ...link, status: "PAID" },
        { ...link, status: "REVOKED" },
        { ...link, type: "RENEWAL" },
      ],
    });

    const figures = await getDashboard(db, LUANDA);
    expect(figures).toMatchObject({ activeStudents: 1, overdueStudents: 1, unpaidLinks: 2 });
    expect((await listStudents(db, { state: "ACTIVE" })).students.map(({ name }) => name)).toEqual(["Rui"]);
    expect((await listStudents(db, { state: "PAST_DUE" })).students.map(({ name }) => name)).toEqual(["Ana"]);
    expect((await listLinks(db, { state: "UNPAID" })).total).toBe(2);
  });
});
