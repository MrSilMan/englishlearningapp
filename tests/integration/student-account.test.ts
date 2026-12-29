import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { hashToken } from "@/server/links/token";
import { getProviders } from "@/server/payments/registry";
import { allowAccessRequest } from "@/server/rate-limit/student-access";
import { getRedis } from "@/server/redis/client";
import { updateDueSubscriptions } from "@/server/services/billing-jobs";
import {
  closeSession,
  createAccessLink,
  findSessionStudent,
  findStudentsToEmail,
  isAccessLinkOpen,
  openSession,
} from "@/server/services/student-access";
import { cancelSubscription, getAccount, getOverduePage } from "@/server/services/student-account";
import { anonymiseStudent } from "@/server/services/student-privacy";
import { deactivateStudent, studentSchema, updateStudent } from "@/server/services/students";
import { FakeStripe } from "../fake-stripe/fake-stripe";
import { checkOut, createJoinLink, createSale, deliver, paymentRow, person, studentRow, subscriptionRow } from "./checkout-helpers";
import { createManager, createStudentRow, createSubscriptionRow, groupsOf } from "./factories";

const db = getDb();
const stripe = new FakeStripe();
const providers = getProviders();
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
let actor: string;
let sale: { groupId: string; planId: string };

beforeAll(async () => {
  actor = await createManager();
  await stripe.listen(Number(new URL(process.env.STRIPE_API_URL!).port));
});
beforeEach(async () => {
  await db.$executeRaw`TRUNCATE "Student", "Group", "Plan" CASCADE`;
  await getRedis().flushdb();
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

const newLink = async (studentId: string) => (await createAccessLink(db, studentId))!.token;
const signIn = async (studentId: string) => hashToken((await openSession(db, hashToken(await newLink(studentId))))!.token);

describe("signing in with a link from an email", () => {
  it("works once, even with two requests at the same moment", async () => {
    const { id } = await createStudentRow();
    const token = await newLink(id);
    expect(await isAccessLinkOpen(db, hashToken(token))).toBe(true);
    const sessions = await Promise.all([1, 2, 3].map(() => openSession(db, hashToken(token))));
    const [session, ...others] = sessions.filter((item) => item !== null);
    expect(others).toEqual([]);
    expect(await isAccessLinkOpen(db, hashToken(token))).toBe(false);
    expect(await findSessionStudent(db, hashToken(session!.token))).toMatchObject({ id });

    // Neither token can be read from the database.
    const stored = JSON.stringify([await db.studentAccessToken.findMany(), await db.studentSession.findMany(), await db.auditLog.findMany()]);
    expect(stored).not.toContain(token);
    expect(stored).not.toContain(session!.token);

    await closeSession(db, hashToken(session!.token));
    expect(await findSessionStudent(db, hashToken(session!.token))).toBeNull();
  });

  it("stops after 30 minutes, and the session after 2 hours", async () => {
    const { id } = await createStudentRow();
    const token = hashToken(await newLink(id));
    const { expiresAt } = await db.studentAccessToken.findUniqueOrThrow({ where: { tokenHash: token } });
    expect(Math.round((expiresAt.getTime() - Date.now()) / 60_000)).toBe(30);
    await db.studentAccessToken.updateMany({ data: { expiresAt: new Date() } });
    expect(await openSession(db, token)).toBeNull();

    const session = await signIn(id);
    const { expiresAt: sessionEnd } = await db.studentSession.findUniqueOrThrow({ where: { tokenHash: session } });
    expect(Math.round((sessionEnd.getTime() - Date.now()) / 60_000)).toBe(120);
    await db.studentSession.updateMany({ data: { expiresAt: new Date() } });
    expect(await findSessionStudent(db, session)).toBeNull();
  });

  it("finds every student with the address, except those who never paid", async () => {
    const email = "familia@example.com";
    const ana = await createStudentRow({ email });
    const rui = await createStudentRow({ email, status: "INACTIVE" });
    await createStudentRow({ email, status: "PENDING" });
    await createStudentRow({ email: "outra@example.com" });
    expect((await findStudentsToEmail(db, email)).sort()).toEqual([ana.id, rui.id].sort());
    expect(await findStudentsToEmail(db, "ninguem@example.com")).toEqual([]);
  });

  it("ends when the manager corrects the email, and when the data is erased", async () => {
    const { id, name, phone, country } = await createStudentRow();
    const [session, link] = [await signIn(id), hashToken(await newLink(id))];
    const details = { name, phone: phone!, country, email: "student@example.com" };
    await updateStudent(db, actor, id, studentSchema.parse({ ...details, name: "Other" }));
    expect(await findSessionStudent(db, session)).not.toBeNull();
    await updateStudent(db, actor, id, studentSchema.parse({ ...details, email: "novo@example.com" }));
    expect(await findSessionStudent(db, session)).toBeNull();
    expect(await openSession(db, link)).toBeNull();

    const again = await signIn(id);
    await deactivateStudent(db, providers, actor, id);
    expect(await findSessionStudent(db, again)).toMatchObject({ id });
    await anonymiseStudent(db, actor, id);
    expect(await findSessionStudent(db, again)).toBeNull();
    expect(await createAccessLink(db, id)).toBeNull();
  });

  it("limits how many emails one address can receive", async () => {
    const answers = [];
    for (let count = 0; count < 4; count++) answers.push(await allowAccessRequest("ana@example.com", null));
    expect(answers).toEqual([true, true, true, false]);
    expect(await allowAccessRequest("rui@example.com", null)).toBe(true);
    expect((await getRedis().keys("*")).join()).not.toContain("example.com");
  });
});

describe("the student's page", () => {
  it("shows only that student's subscriptions and payments, without abandoned checkouts", async () => {
    const other = await checkOut(await createJoinLink(actor, sale), person({ country: "PT" }));
    await deliver(...stripe.pay(other.reference));
    const { studentId, subscriptionId, reference, paymentId } = await checkOut(await createJoinLink(actor, sale), person({ country: "PT" }));
    expect(await getAccount(db, studentId)).toEqual({ subscriptions: [], payments: [] });
    await deliver(...stripe.pay(reference));
    await db.payment.create({
      data: { subscriptionId, status: "EXPIRED", provider: "STRIPE", method: "CARD", amount: 1, currency: "EUR" },
    });

    const { subscriptions, payments } = await getAccount(db, studentId);
    expect(subscriptions).toMatchObject([
      {
        id: subscriptionId, status: "ACTIVE", renewalMode: "AUTOMATIC", whatsappInviteUrl: "https://chat.whatsapp.com/abc",
        canRenew: false, canPayOverdue: false, canCancel: true, isConfirming: false,
      },
    ]);
    expect(payments).toMatchObject([{ id: paymentId, status: "SUCCEEDED", amount: 2500, currency: "EUR" }]);
    // Nothing internal, such as Stripe's references or the manager's notes.
    expect(JSON.stringify([subscriptions, payments])).not.toMatch(/sub_|cs_test|in_|review/i);
  });

  it.each([
    [5.1, {}, false],
    [4.9, {}, true],
    [-1, {}, true],
    [-10, { status: "PAST_DUE" as const }, true],
    [2, { cancelAtPeriodEnd: true }, true],
    [2, { renewalMode: "AUTOMATIC" as const }, false],
    [-1, { status: "EXPIRED" as const }, false],
  ])("offers a renewal %d days before the end, with %o: %s", async (days, changes, canRenew) => {
    const student = await createStudentRow({}, sale.groupId);
    await createSubscriptionRow({ studentId: student.id, ...sale }, { currentPeriodEnd: inDays(days), ...changes });
    expect((await getAccount(db, student.id)).subscriptions).toMatchObject([{ canRenew }]);
  });
});

describe("cancelling", () => {
  async function payByCard() {
    const checkout = await checkOut(await createJoinLink(actor, sale), person({ country: "PT" }));
    await deliver(...stripe.pay(checkout.reference));
    const { providerSubscriptionId } = await subscriptionRow(checkout.subscriptionId);
    return { ...checkout, card: stripe.subscriptions.get(providerSubscriptionId!)! };
  }

  it("stops the card at the end of the paid period, and the student stays until then", async () => {
    const { studentId, subscriptionId, card } = await payByCard();
    expect(await cancelSubscription(db, providers, studentId, subscriptionId)).toBe("ok");
    expect(card).toMatchObject({ status: "active", cancel_at_period_end: true });
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    expect(await groupsOf(studentId)).toEqual([sale.groupId]);
    expect((await getAccount(db, studentId)).subscriptions).toMatchObject([{ canCancel: false, endsAtPeriodEnd: true }]);

    // Stripe says when the period is over.
    await deliver(stripe.change(card.id, { status: "canceled", ended_at: Math.floor(Date.now() / 1000), reason: "cancellation_requested" }));
    expect((await subscriptionRow(subscriptionId)).status).toBe("CANCELED");
    expect(await groupsOf(studentId)).toEqual([]);
  });

  it("changes nothing when Stripe does not answer", async () => {
    const { studentId, subscriptionId, card } = await payByCard();
    stripe.failNext = "/v1/subscriptions";
    expect(await cancelSubscription(db, providers, studentId, subscriptionId)).toBe("automaticRenewal");
    expect(card.cancel_at_period_end).toBe(false);
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false });
  });

  it("ends an overdue card subscription now, or the student can pay what is owed", async () => {
    const { studentId, subscriptionId, card } = await payByCard();
    expect(await getOverduePage(db, providers, studentId, subscriptionId)).toBeNull();
    const failed = stripe.renew(card.id, { paid: false });
    await deliver(failed.invoice, failed.updated);
    expect((await getAccount(db, studentId)).subscriptions).toMatchObject([{ status: "PAST_DUE", canPayOverdue: true, canRenew: false }]);

    const page = await getOverduePage(db, providers, studentId, subscriptionId);
    expect(page).toContain(`/invoice/${failed.invoiceId}`);
    expect(await getOverduePage(db, providers, (await createStudentRow()).id, subscriptionId)).toBeNull();
    await deliver(...stripe.payInvoice(failed.invoiceId));
    expect((await subscriptionRow(subscriptionId)).status).toBe("ACTIVE");
    // The refused charge and the payment are the same invoice, so it appears once.
    expect((await getAccount(db, studentId)).payments.map(({ status }) => status).sort()).toEqual(["SUCCEEDED", "SUCCEEDED"]);

    const again = stripe.renew(card.id, { paid: false });
    await deliver(again.invoice, again.updated);
    expect(await cancelSubscription(db, providers, studentId, subscriptionId)).toBe("ok");
    expect(card.status).toBe("canceled");
    expect((await subscriptionRow(subscriptionId)).status).toBe("CANCELED");
    expect((await studentRow(studentId)).status).toBe("INACTIVE");
  });

  it("a subscription paid each period ends on its due date, or now when that date has passed", async () => {
    const pix = await checkOut(await createJoinLink(actor, sale), person({ country: "BR" }), { method: "PIX" });
    await deliver(...stripe.pay(pix.reference));
    expect(await cancelSubscription(db, providers, pix.studentId, pix.subscriptionId)).toBe("ok");
    expect(await subscriptionRow(pix.subscriptionId)).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    await db.subscription.update({ where: { id: pix.subscriptionId }, data: { currentPeriodEnd: new Date() } });
    await updateDueSubscriptions(db, providers);
    expect(await subscriptionRow(pix.subscriptionId)).toMatchObject({ status: "CANCELED" });
    expect((await paymentRow(pix.paymentId)).status).toBe("SUCCEEDED");

    const student = await createStudentRow({}, sale.groupId);
    const ended = await createSubscriptionRow({ studentId: student.id, ...sale }, { currentPeriodEnd: inDays(-1) });
    expect(await cancelSubscription(db, providers, student.id, ended.id)).toBe("ok");
    expect((await subscriptionRow(ended.id)).status).toBe("CANCELED");
    expect(await groupsOf(student.id)).toEqual([]);
  });

  it("is only possible for the student's own live subscription", async () => {
    const { studentId, subscriptionId, card } = await payByCard();
    const stranger = await createStudentRow();
    expect(await cancelSubscription(db, providers, stranger.id, subscriptionId)).toBe("notFound");
    expect(card.cancel_at_period_end).toBe(false);
    await deactivateStudent(db, providers, actor, studentId);
    expect(await cancelSubscription(db, providers, studentId, subscriptionId)).toBe("notFound");
  });
});
