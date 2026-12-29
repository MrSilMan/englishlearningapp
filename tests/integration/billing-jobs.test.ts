import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { createMulticaixaMock } from "@/server/payments/multicaixa-mock";
import { getProviders } from "@/server/payments/registry";
import { getRedis } from "@/server/redis/client";
import { expireLinksAndPayments, reconcilePayments, updateDueSubscriptions } from "@/server/services/billing-jobs";
import { createRenewalLinks } from "@/server/services/renewals";
import { createAccessLink, openSession } from "@/server/services/student-access";
import { hashToken } from "@/server/links/token";
import { FakeStripe } from "../fake-stripe/fake-stripe";
import { checkOut, createJoinLink, createSale, deliver, linkRow, paymentRow, person, studentRow, subscriptionRow } from "./checkout-helpers";
import { createManager, createStudentRow, createSubscriptionRow, groupsOf } from "./factories";

const db = getDb();
const stripe = new FakeStripe();
const mock = createMulticaixaMock({ redis: getRedis });
const providers = [mock, ...getProviders().filter(({ id }) => id === "STRIPE")];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const inDays = (days: number) => new Date(Date.now() + days * DAY);
let actor: string;
let sale: { groupId: string; planId: string };

beforeAll(async () => {
  actor = await createManager();
  await stripe.listen(Number(new URL(process.env.STRIPE_API_URL!).port));
});
beforeEach(async () => {
  await db.$executeRaw`TRUNCATE "Student", "Group", "Plan" CASCADE`;
  sale = await createSale();
});
afterEach(() => {
  stripe.failNext = null;
});
afterAll(async () => {
  await stripe.close();
  await getPool().end();
  getRedis().disconnect();
});

async function subscribe(days: number, changes: Parameters<typeof createSubscriptionRow>[1] = {}) {
  const student = await createStudentRow({}, sale.groupId);
  const subscription = await createSubscriptionRow({ studentId: student.id, ...sale }, { currentPeriodEnd: inDays(days), ...changes });
  return { studentId: student.id, subscriptionId: subscription.id };
}
const statusOf = async ({ subscriptionId }: { subscriptionId: string }) => (await subscriptionRow(subscriptionId)).status;
const addPayment = (subscriptionId: string, status: "PROCESSING" | "PENDING", data = {}) =>
  db.payment.create({
    data: { subscriptionId, status, provider: "MULTICAIXA_EXPRESS", method: "MULTICAIXA_EXPRESS", amount: 1, currency: "AOA", ...data },
  });
const run = () => updateDueSubscriptions(db, providers);

describe("subscriptions that run out", () => {
  it("become overdue after the grace period, and the student keeps the place", async () => {
    const inGrace = await subscribe(-2.9);
    const late = await subscribe(-3.1);
    const confirming = await subscribe(-3.1);
    await addPayment(confirming.subscriptionId, "PROCESSING");
    // The provider decides about its own renewals.
    const automatic = await subscribe(-3.1, { renewalMode: "AUTOMATIC" });
    await Promise.all([run(), run()]);

    expect(await Promise.all([inGrace, late, confirming, automatic].map(statusOf))).toEqual(["ACTIVE", "PAST_DUE", "ACTIVE", "ACTIVE"]);
    expect(await groupsOf(late.studentId)).toEqual([sale.groupId]);
    expect((await studentRow(late.studentId)).status).toBe("ACTIVE");
    // Two workers at once do the work once.
    expect(await db.auditLog.count({ where: { action: "subscription.overdue", entityId: late.subscriptionId } })).toBe(1);
  });

  it("expire after 30 days, and the student leaves the group", async () => {
    const recent = await subscribe(-29.9, { status: "PAST_DUE" });
    const old = await subscribe(-30.1, { status: "PAST_DUE" });
    const confirming = await subscribe(-30.1, { status: "PAST_DUE" });
    await addPayment(confirming.subscriptionId, "PROCESSING");
    await createRenewalLinks(db);
    await run();

    expect(await Promise.all([recent, old, confirming].map(statusOf))).toEqual(["PAST_DUE", "EXPIRED", "PAST_DUE"]);
    expect(await groupsOf(old.studentId)).toEqual([]);
    expect((await studentRow(old.studentId)).status).toBe("INACTIVE");
    expect(await db.paymentLink.findMany({ where: { subscriptionId: old.subscriptionId } })).toMatchObject([{ status: "EXPIRED" }]);
    expect(await groupsOf(recent.studentId)).toEqual([sale.groupId]);
  });

  it("end on the last paid day when the student cancelled, without a grace period", async () => {
    const ended = await subscribe(-0.01, { cancelAtPeriodEnd: true });
    const running = await subscribe(0.01, { cancelAtPeriodEnd: true });
    const { currentPeriodEnd } = await subscriptionRow(ended.subscriptionId);
    await run();
    expect(await subscriptionRow(ended.subscriptionId)).toMatchObject({ status: "CANCELED", canceledAt: currentPeriodEnd });
    expect(await groupsOf(ended.studentId)).toEqual([]);
    expect(await statusOf(running)).toBe("ACTIVE");
  });

  it("keeps the student active when another subscription is still paid", async () => {
    const old = await subscribe(-31, { status: "PAST_DUE" });
    await createSubscriptionRow({ studentId: old.studentId, ...sale }, { currentPeriodEnd: inDays(10) });
    await run();
    expect(await statusOf(old)).toBe("EXPIRED");
    expect(await groupsOf(old.studentId)).toEqual([sale.groupId]);
    expect((await studentRow(old.studentId)).status).toBe("ACTIVE");
  });

  it("stops the card at Stripe before removing the student, and one failure does not stop the others", async () => {
    const cards = [];
    for (let count = 0; count < 2; count++) {
      const checkout = await checkOut(await createJoinLink(actor, sale), person({ country: "PT" }));
      await deliver(...stripe.pay(checkout.reference));
      const { providerSubscriptionId } = await subscriptionRow(checkout.subscriptionId);
      await db.subscription.update({
        where: { id: checkout.subscriptionId },
        data: { status: "PAST_DUE", currentPeriodEnd: inDays(-31) },
      });
      cards.push({ ...checkout, reference: providerSubscriptionId! });
    }
    const manual = await subscribe(-31, { status: "PAST_DUE" });
    stripe.failNext = `/v1/subscriptions/${cards[0]!.reference}`;
    // The first request fails and the check after it finds the subscription still running.
    await expect(run()).rejects.toThrow("expired-subscriptions: 1 of 3 failed");

    expect(await Promise.all([...cards, manual].map(statusOf))).toEqual(["PAST_DUE", "EXPIRED", "EXPIRED"]);
    expect(cards.map(({ reference }) => stripe.subscriptions.get(reference)!.status)).toEqual(["active", "canceled"]);
    // The next run finishes the work.
    await run();
    expect(await statusOf(cards[0]!)).toBe("EXPIRED");
    expect(stripe.subscriptions.get(cards[0]!.reference)!.status).toBe("canceled");
  });
});

describe("links and payments that run out", () => {
  it("are marked as expired, and an abandoned enrolment with them", async () => {
    const link = await createJoinLink(actor, sale);
    const open = await createJoinLink(actor, sale);
    const abandoned = await checkOut(link, person({ country: "PT" }));
    const active = await checkOut(open, person({ country: "PT" }));
    const interrupted = await addPayment(active.subscriptionId, "PENDING", { createdAt: new Date(Date.now() - 2 * HOUR) });
    await db.subscription.updateMany({ data: { createdAt: new Date(Date.now() - 2 * HOUR) } });
    await db.paymentLink.update({ where: { id: link.id }, data: { expiresAt: inDays(-0.01) } });

    // The checkout is still open at Stripe, so the student may be paying right now.
    await expireLinksAndPayments(db);
    expect(await linkRow(link.id)).toMatchObject({ status: "EXPIRED" });
    expect(await linkRow(open.id)).toMatchObject({ status: "OPENED" });
    expect(await paymentRow(interrupted.id)).toMatchObject({ status: "EXPIRED" });
    expect(await paymentRow(abandoned.paymentId)).toMatchObject({ status: "PENDING" });
    expect(await statusOf(abandoned)).toBe("PENDING");

    stripe.expire(abandoned.reference);
    await db.payment.update({ where: { id: abandoned.paymentId }, data: { createdAt: new Date(Date.now() - HOUR) } });
    await reconcilePayments(db, providers, "recent");
    await expireLinksAndPayments(db);
    expect(await paymentRow(abandoned.paymentId)).toMatchObject({ status: "EXPIRED" });
    expect(await statusOf(abandoned)).toBe("EXPIRED");
    expect(await statusOf(active)).toBe("PENDING");
  });

  it("deletes old sign-in links and sessions, and keeps the ones in use", async () => {
    const { studentId } = await subscribe(10);
    const create = async () => hashToken((await createAccessLink(db, studentId))!.token);
    const [old, current] = [await create(), await create()];
    await openSession(db, await create());
    await db.studentAccessToken.update({ where: { tokenHash: old }, data: { expiresAt: inDays(-1) } });
    await expireLinksAndPayments(db);
    expect(await db.studentAccessToken.count({ where: { tokenHash: old } })).toBe(0);
    expect(await db.studentAccessToken.count({ where: { tokenHash: current } })).toBe(1);
    expect(await db.studentSession.count({ where: { studentId } })).toBe(1);
    await db.studentSession.updateMany({ data: { expiresAt: inDays(-1) } });
    await expireLinksAndPayments(db);
    expect(await db.studentSession.count({ where: { studentId } })).toBe(0);
  });
});

describe("payment reconciliation", () => {
  const age = (id: string, ms: number) => db.payment.update({ where: { id }, data: { createdAt: new Date(Date.now() - ms) } });

  it("activates a student whose confirmation never arrived, even when another payment fails", async () => {
    const newCheckout = async (link = createJoinLink(actor, sale)) => checkOut(await link, person({ country: "BR" }), { method: "PIX" });
    const [lost, broken, recent, slow] = [await newCheckout(), await newCheckout(), await newCheckout(), await newCheckout()];
    for (const { reference } of [lost, recent, slow]) stripe.pay(reference);
    await age(lost.paymentId, HOUR);
    await age(broken.paymentId, HOUR);
    await age(slow.paymentId, 2 * DAY);
    stripe.sessions.delete(broken.reference);

    await expect(reconcilePayments(db, providers, "recent")).rejects.toThrow("payment-reconciliation: 1 of 2 failed");
    expect(await Promise.all([lost, broken, recent, slow].map(statusOf))).toEqual(["ACTIVE", "PENDING", "PENDING", "PENDING"]);
    expect(await groupsOf(lost.studentId)).toEqual([sale.groupId]);

    await reconcilePayments(db, providers, "old");
    expect(await statusOf(slow)).toBe("ACTIVE");
  });
});
