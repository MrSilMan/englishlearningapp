import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/webhooks/multicaixa/route";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { createMulticaixaMock, type MockCallback } from "@/server/payments/multicaixa-mock";
import { getProviders } from "@/server/payments/registry";
import { getRedis } from "@/server/redis/client";
import { getCheckoutStatus, startCheckout } from "@/server/services/checkout";
import { getJoinPage } from "@/server/services/join";
import { listPaymentsToReview } from "@/server/services/payments";
import { receiveEvent, reconcilePayment } from "@/server/services/webhooks";
import { FakeStripe } from "../fake-stripe/fake-stripe";
import {
  checkOut,
  createJoinLink,
  createSale,
  deliver as deliverStripe,
  linkRow,
  paymentRow,
  person,
  resultOf,
  studentRow,
  subscriptionRow,
  urls,
  type Link,
} from "./checkout-helpers";
import { createManager, groupsOf } from "./factories";

const db = getDb();
const stripe = new FakeStripe();
// Answers only when a test says so. The route has its own copy, and both read the same Redis.
const mock = createMulticaixaMock({ redis: getRedis });
const providers = [mock, ...getProviders().filter(({ id }) => id === "STRIPE")];
let actor: string;
let sale: { groupId: string; planId: string };

beforeAll(async () => {
  actor = await createManager();
  await stripe.listen(Number(new URL(process.env.STRIPE_API_URL!).port));
});
beforeEach(async () => {
  sale = await createSale();
});
afterAll(async () => {
  await stripe.close();
  await getPool().end();
  getRedis().disconnect();
});

const newLink = () => createJoinLink(actor, sale);
const PAYER = "+244923456789";
const payInApp = (link: Link, details = person(), payerPhone = PAYER) =>
  checkOut(link, details, { method: "MULTICAIXA_EXPRESS", payerPhone, providers });
const send = (callback: MockCallback) =>
  POST(new Request("http://localhost/api/webhooks/multicaixa", { method: "POST", ...callback }));
const deliver = async (callback: MockCallback) => resultOf(await send(callback));

describe("Multicaixa Express", () => {
  it("asks for the agreed amount in kwanza and activates the subscription once approved", async () => {
    const link = await newLink();
    const { reference, url, studentId, paymentId, subscriptionId } = await payInApp(link);
    // There is no page to pay on: the student waits on ours.
    expect(url).toBe(urls.statusUrl(reference));
    expect(await paymentRow(paymentId)).toMatchObject({
      provider: "MULTICAIXA_EXPRESS",
      method: "MULTICAIXA_EXPRESS",
      amount: 2_000_000,
      currency: "AOA",
      status: "PENDING",
    });
    const status = await getCheckoutStatus(db, { tokenHash: link.tokenHash }, reference);
    expect(status).toMatchObject({ state: "waiting", method: "MULTICAIXA_EXPRESS", amount: 2_000_000, currency: "AOA" });

    expect(await deliver(await mock.decide(reference, "approved"))).toBe("processed");
    const { paidAt } = await paymentRow(paymentId);
    const subscription = await subscriptionRow(subscriptionId);
    expect(subscription).toMatchObject({ status: "ACTIVE", renewalMode: "MANUAL", currentPeriodStart: paidAt, providerSubscriptionId: null });
    const days = (subscription.currentPeriodEnd!.getTime() - paidAt!.getTime()) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(28);
    expect(days).toBeLessThanOrEqual(31);
    expect(await studentRow(studentId)).toMatchObject({ status: "ACTIVE" });
    expect(await groupsOf(studentId)).toEqual([sale.groupId]);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
    expect(await getCheckoutStatus(db, { tokenHash: link.tokenHash }, reference)).toMatchObject({ state: "confirmed" });
  });

  it("explains a refusal and lets the student try again", async () => {
    const link = await newLink();
    const details = person();
    const first = await payInApp(link, details);
    expect(await deliver(await mock.decide(first.reference, "rejected"))).toBe("processed");
    expect(await paymentRow(first.paymentId)).toMatchObject({ status: "FAILED", failureCode: "rejected" });
    expect(await getCheckoutStatus(db, { tokenHash: link.tokenHash }, first.reference)).toMatchObject({ state: "notPaid", reason: "rejected" });
    expect(await groupsOf(first.studentId)).toEqual([]);
    expect(await linkRow(link.id)).toMatchObject({ status: "OPENED" });

    const second = await payInApp(link, details);
    expect(second.reference).not.toBe(first.reference);
    await deliver(await mock.decide(second.reference, "approved"));
    expect(await groupsOf(second.studentId)).toEqual([sale.groupId]);
    expect(await getCheckoutStatus(db, { tokenHash: link.tokenHash }, second.reference)).toMatchObject({ state: "confirmed" });
  });

  it("explains that the time ran out and lets the student try again", async () => {
    const link = await newLink();
    const details = person();
    const first = await payInApp(link, details);
    await deliver(await mock.decide(first.reference, "timedOut"));
    expect(await paymentRow(first.paymentId)).toMatchObject({ status: "EXPIRED" });
    expect(await getCheckoutStatus(db, { tokenHash: link.tokenHash }, first.reference)).toMatchObject({ state: "notPaid", reason: "timedOut" });
    const second = await payInApp(link, details);
    await deliver(await mock.decide(second.reference, "approved"));
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
  });

  it("enrols once when the approval is sent several times", async () => {
    const link = await newLink();
    const { reference, studentId, subscriptionId } = await payInApp(link);
    const callback = await mock.decide(reference, "approved");
    const answers = await Promise.all(Array.from({ length: 5 }, () => send(callback)));
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    expect(await deliver(callback)).toBe("duplicate");
    expect(await groupsOf(studentId)).toEqual([sale.groupId]);
    expect(await db.payment.count({ where: { subscriptionId } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: subscriptionId, action: "subscription.activated" } })).toBe(1);
  });

  it("flags a second charge for the same request, without giving more time or another place", async () => {
    const { reference, studentId, subscriptionId } = await payInApp(await newLink());
    const callback = await mock.decide(reference, "approved");
    await deliver(callback);
    const before = await subscriptionRow(subscriptionId);
    const { event } = mock.readWebhook(callback.body, new Headers(callback.headers))!;
    const again = `again-${reference}`;
    const extra = { ...event!, id: again, data: { ...event!.data, id: again, transactionId: again } };
    expect(await receiveEvent(db, providers, mock, extra)).toBe("processed");
    expect(await db.payment.findMany({ where: { subscriptionId }, orderBy: { createdAt: "asc" } })).toMatchObject([
      { status: "SUCCEEDED", reviewReason: null },
      { status: "SUCCEEDED", reviewReason: "DUPLICATE_PAYMENT" },
    ]);
    expect((await subscriptionRow(subscriptionId)).currentPeriodEnd).toEqual(before.currentPeriodEnd);
    expect(await groupsOf(studentId)).toEqual([sale.groupId]);
  });

  it("refuses a message with a wrong signature or changed text", async () => {
    const { reference, studentId } = await payInApp(await newLink());
    const callback = await mock.decide(reference, "approved");
    const attempts = [
      { ...callback, headers: {} },
      { ...callback, body: callback.body.replace("2000000", "1") },
    ];
    for (const attempt of attempts) expect((await send(attempt)).status).toBe(400);
    expect(await groupsOf(studentId)).toEqual([]);
  });

  it("does not save the phone number that pays", async () => {
    const { reference, paymentId } = await payInApp(await newLink());
    const callback = await mock.decide(reference, "approved");
    expect(callback.body).toContain(PAYER);
    await deliver(callback);
    const saved = [
      await db.webhookEvent.findMany({ where: { provider: "MULTICAIXA_EXPRESS" } }),
      await db.auditLog.findMany({ where: { entityId: paymentId } }),
      await paymentRow(paymentId),
    ];
    expect(JSON.stringify(saved)).not.toContain(PAYER.slice(4));
  });

  it("sends one request when the form is sent again, and a new one to another number", async () => {
    const link = await newLink();
    const details = person();
    const first = await payInApp(link, details);
    expect((await payInApp(link, details)).reference).toBe(first.reference);
    const other = await payInApp(link, details, "+244912000000");
    expect(other.reference).not.toBe(first.reference);
    expect(await mock.getCheckout(first.reference)).toMatchObject({ state: "expired" });
    expect(await paymentRow(first.paymentId)).toMatchObject({ status: "EXPIRED" });
  });

  it("keeps an answer that arrives before the request is saved", async () => {
    const quick = {
      ...mock,
      startCheckout: async (input: Parameters<typeof mock.startCheckout>[0]) => {
        const checkout = await mock.startCheckout(input);
        await deliver(await mock.decide(checkout.reference, input.payerPhone === PAYER ? "approved" : "rejected"));
        return checkout;
      },
    };
    const options = { method: "MULTICAIXA_EXPRESS", providers: [quick] } as const;
    const approved = await checkOut(await newLink(), person(), { ...options, payerPhone: PAYER });
    expect(await paymentRow(approved.paymentId)).toMatchObject({ status: "SUCCEEDED", checkoutSessionId: approved.reference });
    const rejected = await checkOut(await newLink(), person(), { ...options, payerPhone: "+244912000000" });
    expect(await paymentRow(rejected.paymentId)).toMatchObject({ status: "FAILED", failureCode: "rejected" });
  });
});

describe("changing between Multicaixa Express and card", () => {
  it("closes the request in the app, and remembers the choice only in that browser", async () => {
    const link = await newLink();
    const details = person();
    const inApp = await payInApp(link, details);
    expect(await getJoinPage(db, link.tokenHash, inApp.reference)).toMatchObject({ method: "MULTICAIXA_EXPRESS" });
    expect(await getJoinPage(db, link.tokenHash)).toMatchObject({ method: null });
    const card = await checkOut(link, details, { providers });
    expect(await mock.getCheckout(inApp.reference)).toMatchObject({ state: "expired" });
    expect(card.subscriptionId).toBe(inApp.subscriptionId);
    await deliverStripe(...stripe.pay(card.reference));
    expect(await subscriptionRow(card.subscriptionId)).toMatchObject({ status: "ACTIVE", renewalMode: "AUTOMATIC" });
  });

  it("does not ask for a card when the student has just approved in the app", async () => {
    const link = await newLink();
    const details = person();
    const inApp = await payInApp(link, details);
    const callback = await mock.decide(inApp.reference, "approved");
    const { url } = await checkOut(link, details, { providers });
    expect(url).toBe(urls.statusUrl(inApp.reference));
    await deliver(callback);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
    expect(await db.payment.count({ where: { paymentLinkId: link.id } })).toBe(1);
  });

  it("closes someone else's card checkout for the same link, and flags a payment that still arrives", async () => {
    const link = await newLink();
    const [card, inApp] = [await checkOut(link, person(), { providers }), await payInApp(link)];
    await deliver(await mock.decide(inApp.reference, "approved"));
    expect(stripe.sessions.get(card.reference)?.status).toBe("expired");

    const other = await newLink();
    const [late, first] = [await payInApp(other), await checkOut(other, person(), { providers })];
    const approval = await mock.decide(late.reference, "approved");
    await deliverStripe(...stripe.pay(first.reference));
    await deliver(approval);
    expect(await groupsOf(late.studentId)).toEqual([]);
    expect(await listPaymentsToReview(db)).toContainEqual(
      expect.objectContaining({ id: late.paymentId, reviewReason: "DUPLICATE_PAYMENT", method: "MULTICAIXA_EXPRESS" }),
    );
  });

  it("refuses a method that is not offered in that country", async () => {
    const { request } = await checkOut(await newLink(), person({ country: "PT" }));
    for (const method of ["MULTICAIXA_EXPRESS", "PIX"] as const) {
      expect(await startCheckout(db, providers, { ...request, method })).toEqual({ ok: false, error: "methodUnavailable" });
    }
  });
});

describe("asking the gateway when its message was lost", () => {
  it.each([
    ["approved", { status: "SUCCEEDED" }],
    ["rejected", { status: "FAILED", failureCode: "rejected" }],
  ] as const)("finds out that the payment was %s", async (outcome, expected) => {
    const { reference, paymentId } = await payInApp(await newLink());
    expect(await reconcilePayment(db, providers, paymentId)).toBe("unchanged");
    const lost = await mock.decide(reference, outcome);
    expect(await reconcilePayment(db, providers, paymentId)).toBe("updated");
    expect(await paymentRow(paymentId)).toMatchObject(expected);
    // The message arrives after all, and changes nothing.
    await deliver(lost);
    expect(await paymentRow(paymentId)).toMatchObject({ ...expected, reviewReason: null });
    expect(await reconcilePayment(db, providers, paymentId)).toBe("unchanged");
  });

  it("gives up once the time to approve has passed", async () => {
    const { reference, paymentId } = await payInApp(await newLink());
    await getRedis().hset(`multicaixa-mock:${reference}`, "expiresAt", new Date(Date.now() - 1000).toISOString());
    expect(await reconcilePayment(db, providers, paymentId)).toBe("updated");
    expect(await paymentRow(paymentId)).toMatchObject({ status: "EXPIRED" });
  });
});
