import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { createProviders, getProviders } from "@/server/payments/registry";
import { getRedis } from "@/server/redis/client";
import { getCheckoutStatus } from "@/server/services/checkout";
import { listPaymentsToReview } from "@/server/services/payments";
import { deactivateStudent } from "@/server/services/students";
import { receiveEvent, reconcilePayment } from "@/server/services/webhooks";
import { FakeStripe, type FakeEvent } from "../fake-stripe/fake-stripe";
import { checkOut, createJoinLink, createSale, deliver, linkRow, paymentRow, person, studentRow, subscriptionRow } from "./checkout-helpers";
import { createManager, groupsOf } from "./factories";

const db = getDb();
const stripe = new FakeStripe();
const automatic = createProviders(parseEnv({ ...process.env, PIX_AUTOMATIC_ENABLED: "true" }));
let actor: string;
let sale: { groupId: string; planId: string };

beforeAll(async () => {
  actor = await createManager();
  await stripe.listen(Number(new URL(process.env.STRIPE_API_URL!).port));
});
beforeEach(async () => {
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

const newLink = () => createJoinLink(actor, sale);
const payWithPix = async (link: Awaited<ReturnType<typeof newLink>>, details = person({ country: "BR" })) =>
  checkOut(link, details, { method: "PIX" });

describe("one-time Pix", () => {
  it("asks for a single payment in reais, with a code that expires", async () => {
    const { reference, paymentId, subscriptionId } = await payWithPix(await newLink());
    const { params } = stripe.sessions.get(reference)!;
    expect(params).toMatchObject({
      mode: "payment",
      "allowed_payment_method_types[0]": "pix",
      "line_items[0][price_data][currency]": "brl",
      "line_items[0][price_data][unit_amount]": "12000",
      "payment_method_options[pix][expires_after_seconds]": "1800",
      "payment_method_options[pix][amount_includes_iof]": "never",
      "payment_intent_data[metadata][paymentId]": paymentId,
      locale: "pt-BR",
    });
    expect(JSON.stringify(params)).not.toMatch(/recurring|subscription_data/);
    expect(await paymentRow(paymentId)).toMatchObject({ provider: "STRIPE", method: "PIX", currency: "BRL", amount: 12_000 });
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "PENDING", renewalMode: "MANUAL" });
  });

  it("waits until the bank confirms, and then works out the paid month", async () => {
    const link = await newLink();
    const { reference, studentId, paymentId, subscriptionId } = await payWithPix(link);
    // 31 January at 23:30 in São Paulo is already February in UTC.
    const paidAt = new Date("2027-02-01T02:30:00Z");
    await deliver(stripe.useCode(reference, { paidAt }));
    expect(await paymentRow(paymentId)).toMatchObject({ status: "PROCESSING" });
    expect(await getCheckoutStatus(db, { tokenHash: link.tokenHash }, reference)).toMatchObject({ state: "waiting", method: "PIX", amount: 12_000 });
    expect(await groupsOf(studentId)).toEqual([]);

    const settled = stripe.settle(reference, true);
    const event = { ...JSON.parse(settled.body), created: paidAt.getTime() / 1000 };
    const [provider] = getProviders().filter(({ id }) => id === "STRIPE");
    const data = event.data.object;
    await receiveEvent(db, getProviders(), provider!, { id: event.id, type: event.type, occurredAt: paidAt, data });
    expect(await paymentRow(paymentId)).toMatchObject({ status: "SUCCEEDED", paidAt, providerPaymentId: expect.stringMatching(/^pi_/) });
    expect(await subscriptionRow(subscriptionId)).toMatchObject({
      status: "ACTIVE",
      renewalMode: "MANUAL",
      providerSubscriptionId: null,
      billingAnchorDay: 31,
      currentPeriodStart: paidAt,
      currentPeriodEnd: new Date("2027-03-01T02:30:00Z"), // 28 February, 23:30 in São Paulo
    });
    expect(await studentRow(studentId)).toMatchObject({ status: "ACTIVE", country: "BR" });
    expect(await groupsOf(studentId)).toEqual([sale.groupId]);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
  });

  it("lets the student pay with a new code after the first one expired", async () => {
    const link = await newLink();
    const details = person({ country: "BR" });
    const first = await payWithPix(link, details);
    const completed = stripe.useCode(first.reference);
    const expired = stripe.settle(first.reference, false);
    // The messages arrive in the wrong order.
    await deliver(expired, completed);
    expect(await paymentRow(first.paymentId)).toMatchObject({ status: "EXPIRED" });
    expect(await getCheckoutStatus(db, { tokenHash: link.tokenHash }, first.reference)).toMatchObject({ state: "notPaid", reason: "timedOut" });
    expect(await linkRow(link.id)).toMatchObject({ status: "OPENED" });

    const second = await payWithPix(link, details);
    expect(second.reference).not.toBe(first.reference);
    expect(second.subscriptionId).toBe(first.subscriptionId);
    await deliver(...stripe.pay(second.reference));
    expect(await paymentRow(second.paymentId)).toMatchObject({ status: "SUCCEEDED", reviewReason: null });
    expect(await groupsOf(second.studentId)).toEqual([sale.groupId]);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
  });

  it("gives the same result when messages are repeated or arrive at once", async () => {
    const link = await newLink();
    const { reference, studentId, paymentId, subscriptionId } = await payWithPix(link);
    const [completed, paid] = stripe.pay(reference) as [FakeEvent, FakeEvent];
    await Promise.all([deliver(paid), deliver(completed), deliver(paid), deliver(paid)]);
    // Stripe can also send the same news as another event.
    await deliver(stripe.event("checkout.session.completed", JSON.parse(paid.body).data.object), completed);
    expect(await paymentRow(paymentId)).toMatchObject({ status: "SUCCEEDED", reviewReason: null });
    expect(await db.payment.count({ where: { subscriptionId } })).toBe(1);
    expect(await groupsOf(studentId)).toEqual([sale.groupId]);
    expect(await db.auditLog.count({ where: { entityId: subscriptionId, action: "subscription.activated" } })).toBe(1);
  });

  it("closes the card checkout when the student changes to Pix, and does not renew by itself", async () => {
    const link = await newLink();
    const details = person({ country: "BR" });
    const card = await checkOut(link, details);
    const pix = await payWithPix(link, details);
    expect(stripe.sessions.get(card.reference)?.status).toBe("expired");
    expect(await paymentRow(card.paymentId)).toMatchObject({ status: "EXPIRED" });
    expect(pix.subscriptionId).toBe(card.subscriptionId);
    await deliver(...stripe.pay(pix.reference));
    expect(await subscriptionRow(pix.subscriptionId)).toMatchObject({ status: "ACTIVE", renewalMode: "MANUAL" });
    // Nothing to cancel at Stripe.
    expect(await deactivateStudent(db, getProviders(), actor, pix.studentId)).toBe("ok");
  });

  it("flags an extra Pix without trying to cancel a renewal", async () => {
    const link = await newLink();
    const [first, second] = [await payWithPix(link), await payWithPix(link)];
    await deliver(...stripe.pay(first.reference).concat(stripe.pay(second.reference)));
    expect(await groupsOf(first.studentId)).toEqual([sale.groupId]);
    expect(await groupsOf(second.studentId)).toEqual([]);
    expect(await paymentRow(second.paymentId)).toMatchObject({ status: "SUCCEEDED", reviewReason: "DUPLICATE_PAYMENT" });
    expect(await listPaymentsToReview(db)).toContainEqual(expect.objectContaining({ id: second.paymentId, method: "PIX" }));
  });

  it("records a full refund", async () => {
    const { reference, paymentId } = await payWithPix(await newLink());
    await deliver(...stripe.pay(reference));
    await deliver(stripe.refund((await paymentRow(paymentId)).providerPaymentId!));
    expect(await paymentRow(paymentId)).toMatchObject({ status: "REFUNDED" });
  });
});

describe("Pix Automático", () => {
  const start = async () => checkOut(await newLink(), person({ country: "BR" }), { method: "PIX", providers: automatic });

  it("asks permission for exactly this price every month", async () => {
    const { reference, subscriptionId } = await start();
    const { params } = stripe.sessions.get(reference)!;
    expect(params).toMatchObject({
      mode: "subscription",
      "allowed_payment_method_types[0]": "pix",
      "line_items[0][price_data][recurring][interval]": "month",
      "payment_method_options[pix][mandate_options][amount]": "12000",
      "payment_method_options[pix][mandate_options][amount_type]": "maximum",
      "payment_method_options[pix][mandate_options][payment_schedule]": "monthly",
      "payment_method_options[pix][mandate_options][amount_includes_iof]": "never",
    });
    await deliver(...stripe.pay(reference));
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "ACTIVE", renewalMode: "AUTOMATIC", billingAnchorDay: null });
  });

  it("does not call a student late while the bank is still processing the renewal", async () => {
    const { reference, subscriptionId } = await start();
    await deliver(...stripe.pay(reference));
    const { providerSubscriptionId } = await subscriptionRow(subscriptionId);
    const slow = stripe.renew(providerSubscriptionId!, { paid: false, processing: true });
    await deliver(slow.updated);
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "ACTIVE" });

    const refused = stripe.renew(providerSubscriptionId!, { paid: false, invoiceId: slow.invoiceId });
    await deliver(refused.invoice, refused.updated);
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "PAST_DUE" });
  });
});

describe("asking Stripe when its message was lost", () => {
  it.each(["CARD", "PIX"] as const)("finds out that a %s checkout was paid", async (method) => {
    const link = await newLink();
    const { reference, studentId, paymentId } = await checkOut(link, person({ country: "BR" }), { method });
    expect(await reconcilePayment(db, getProviders(), paymentId)).toBe("unchanged");
    const lost = stripe.pay(reference);
    expect(await reconcilePayment(db, getProviders(), paymentId)).toBe("updated");
    expect(await paymentRow(paymentId)).toMatchObject({ status: "SUCCEEDED" });
    expect(await groupsOf(studentId)).toEqual([sale.groupId]);

    // The messages arrive after all, and change nothing.
    await deliver(...lost);
    expect(await reconcilePayment(db, getProviders(), paymentId)).toBe("unchanged");
    expect(await db.payment.count({ where: { paymentLinkId: link.id } })).toBe(1);
  });

  it("finds out that a code expired, and leaves one that is still being confirmed", async () => {
    const { reference, paymentId } = await payWithPix(await newLink());
    stripe.useCode(reference);
    expect(await reconcilePayment(db, getProviders(), paymentId)).toBe("unchanged");
    stripe.settle(reference, false);
    expect(await reconcilePayment(db, getProviders(), paymentId)).toBe("updated");
    expect(await paymentRow(paymentId)).toMatchObject({ status: "EXPIRED" });

    const closed = await checkOut(await newLink(), person({ country: "BR" }));
    stripe.expire(closed.reference);
    expect(await reconcilePayment(db, getProviders(), closed.paymentId)).toBe("updated");
    expect(await paymentRow(closed.paymentId)).toMatchObject({ status: "EXPIRED" });
  });
});
