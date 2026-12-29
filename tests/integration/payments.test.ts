import { randomInt } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/webhooks/stripe/route";
import type { CountryCode } from "@/config/markets";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { hashToken } from "@/server/links/token";
import { getProviders } from "@/server/payments/registry";
import { getRedis } from "@/server/redis/client";
import { closeCheckouts, getCheckoutStatus, startCheckout } from "@/server/services/checkout";
import { confirmJoin, getJoinPage } from "@/server/services/join";
import { createLink, linkSchema, revokeLink } from "@/server/services/links";
import { listPaymentsToReview, resolvePayment } from "@/server/services/payments";
import { deactivateStudent, studentSchema } from "@/server/services/students";
import { FakeStripe, type FakeEvent } from "../fake-stripe/fake-stripe";
import { FAKE_STRIPE_PORTS } from "../test-database";
import { createGroupRow, createManager, createPlanRow, createStudentRow, createSubscriptionRow, groupsOf } from "./factories";

const db = getDb();
const stripe = new FakeStripe();
let actor: string;
let groupId: string;
let planId: string;

beforeAll(async () => {
  actor = await createManager();
  await stripe.listen(FAKE_STRIPE_PORTS[1]!);
});
beforeEach(async () => {
  groupId = (await createGroupRow({ whatsappInviteUrl: "https://chat.whatsapp.com/abc" })).id;
  const prices = [
    { country: null, currency: "EUR", amount: 2500 },
    { country: "AO", currency: "AOA", amount: 2_000_000 },
    { country: "BR", currency: "BRL", amount: 12_000 },
  ];
  planId = (await db.plan.create({ data: { name: "Plano mensal", prices: { create: prices } } })).id;
});
afterEach(() => {
  stripe.failNext = null;
});
afterAll(async () => {
  await stripe.close();
  await getPool().end();
  getRedis().disconnect();
});

const PHONES: Record<string, () => string> = {
  AO: () => `9${randomInt(1e7, 1e8)}`,
  BR: () => `119${randomInt(1e7, 1e8)}`,
  PT: () => `91${randomInt(1e6, 1e7)}`,
};
const person = (changes: { country?: CountryCode; phone?: string; email?: string; name?: string } = {}) => {
  const country = changes.country ?? "AO";
  return studentSchema.parse({ name: "Ana Silva", email: "ana@example.com", country, phone: PHONES[country]!(), ...changes });
};

async function newLink() {
  const expiresOn = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const input = { groupId, planId, name: "", country: "", phone: "", customAmount: "", customCurrency: "", expiresOn };
  const result = await createLink(db, actor, linkSchema("Africa/Luanda").parse(input));
  if (!result.ok) throw new Error(JSON.stringify(result));
  return { id: result.link.id, tokenHash: hashToken(result.link.token) };
}
type Link = Awaited<ReturnType<typeof newLink>>;

const urls = {
  statusUrl: (reference: string) => `http://localhost:3000/join/x/pagamento?sessao=${reference}`,
  cancelUrl: "http://localhost:3000/join/x",
};

/** What the join form does: confirm the details, then open the checkout. */
async function checkOut(link: Link, details = person()) {
  const confirmed = await confirmJoin(db, link.tokenHash, details);
  if (!confirmed.ok) throw new Error(confirmed.error);
  const { linkId, studentId } = confirmed;
  const request = { linkId, studentId, country: details.country, email: details.email, ...urls };
  const checkout = await startCheckout(db, getProviders(), request);
  if (!checkout.ok) throw new Error(checkout.error);
  const payment = await db.payment.findUniqueOrThrow({ where: { checkoutSessionId: checkout.reference } });
  return { ...checkout, studentId, request, paymentId: payment.id, subscriptionId: payment.subscriptionId };
}

const send = ({ body, signature }: Pick<FakeEvent, "body" | "signature">) =>
  POST(new Request("http://localhost/api/webhooks/stripe", { method: "POST", body, headers: { "stripe-signature": signature } }));

async function deliver(...events: FakeEvent[]) {
  const results = [];
  for (const event of events) results.push(((await (await send(event)).json()) as { result: string }).result);
  return results;
}

/** A student who has paid and is in the group. */
async function enrolled(details = person()) {
  const link = await newLink();
  const checkout = await checkOut(link, details);
  await deliver(...stripe.pay(checkout.reference));
  const subscription = await subscriptionRow(checkout.subscriptionId);
  expect(subscription.status).toBe("ACTIVE");
  return { ...checkout, link, stripeId: subscription.providerSubscriptionId! };
}

const paymentRow = (id: string) => db.payment.findUniqueOrThrow({ where: { id } });
const subscriptionRow = (id: string) => db.subscription.findUniqueOrThrow({ where: { id } });
const linkRow = (id: string) => db.paymentLink.findUniqueOrThrow({ where: { id } });
const studentRow = (id: string) => db.student.findUniqueOrThrow({ where: { id } });
const fakeSubscriptionOf = (paymentId: string) =>
  [...stripe.subscriptions.values()].find(({ metadata }) => metadata.paymentId === paymentId);

describe("opening the checkout", () => {
  it.each([
    ["BR", "brl", "12000"],
    ["AO", "aoa", "2000000"],
    ["PT", "eur", "2500"],
  ] as const)("charges the right amount and currency in %s", async (country, currency, amount) => {
    const { reference, paymentId, subscriptionId, url } = await checkOut(await newLink(), person({ country }));
    const { params } = stripe.sessions.get(reference)!;
    expect(url).toContain(reference);
    expect(params).toMatchObject({
      mode: "subscription",
      "allowed_payment_method_types[0]": "card",
      "line_items[0][price_data][currency]": currency,
      "line_items[0][price_data][unit_amount]": amount,
      "line_items[0][price_data][recurring][interval]": "month",
      "adaptive_pricing[enabled]": "false",
      locale: country === "BR" ? "pt-BR" : "pt",
      client_reference_id: paymentId,
      "subscription_data[metadata][subscriptionId]": subscriptionId,
    });
    expect(await paymentRow(paymentId)).toMatchObject({ status: "PENDING", provider: "STRIPE", method: "CARD", currency: currency.toUpperCase() });
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "PENDING", renewalMode: "AUTOMATIC" });
  });

  it("returns to the same checkout when the form is sent again, even twice at once", async () => {
    const link = await newLink();
    const details = person();
    const { studentId, linkId } = (await confirmJoin(db, link.tokenHash, details)) as { studentId: string; linkId: string };
    const request = { linkId, studentId, country: details.country, email: details.email, ...urls };
    const answers = await Promise.all([1, 2].map(() => startCheckout(db, getProviders(), request)));
    answers.push(await startCheckout(db, getProviders(), request));
    expect(new Set(answers.map((answer) => answer.ok && answer.reference)).size).toBe(1);
    expect(await db.payment.count({ where: { paymentLinkId: link.id } })).toBe(1);
  });

  it("replaces the checkout when the email or the price changes", async () => {
    const link = await newLink();
    const details = person();
    const first = await checkOut(link, details);
    const second = await checkOut(link, { ...details, email: "nova@example.com" });
    expect(stripe.sessions.get(first.reference)?.status).toBe("expired");
    expect(await paymentRow(first.paymentId)).toMatchObject({ status: "EXPIRED" });

    await db.planPrice.updateMany({ where: { planId, country: "AO" }, data: { amount: 3_000_000 } });
    const third = await checkOut(link, { ...details, email: "nova@example.com" });
    expect(stripe.sessions.get(second.reference)?.status).toBe("expired");
    expect(stripe.sessions.get(third.reference)?.params["line_items[0][price_data][unit_amount]"]).toBe("3000000");
    // Three attempts, one enrolment.
    expect(third.subscriptionId).toBe(first.subscriptionId);

    await deliver(...stripe.pay(third.reference));
    expect(await studentRow(third.studentId)).toMatchObject({ status: "ACTIVE", email: "nova@example.com" });
    expect(await subscriptionRow(third.subscriptionId)).toMatchObject({ amount: 3_000_000 });
  });

  it("does not ask for a second payment while the first is being confirmed", async () => {
    const link = await newLink();
    const details = person();
    const first = await checkOut(link, details);
    const events = stripe.pay(first.reference);
    const again = await checkOut(link, details);
    expect(again.url).toBe(urls.statusUrl(first.reference));
    await deliver(...events);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
  });

  it("uses only the email typed now for a phone number we already know", async () => {
    const phone = PHONES.AO!();
    const known = await createStudentRow({ phone: `+244${phone}`, email: "secret@example.com", stripeCustomerId: `cus_${phone}`, status: "INACTIVE" });
    const { reference, studentId } = await checkOut(await newLink(), person({ phone }));
    expect(studentId).toBe(known.id);
    const { params } = stripe.sessions.get(reference)!;
    expect(params.customer_email).toBe("ana@example.com");
    expect(JSON.stringify(params)).not.toMatch(/secret@example|cus_/);
  });

  it("recovers when Stripe is down", async () => {
    const link = await newLink();
    const details = person();
    stripe.failNext = "/v1/checkout";
    await expect(checkOut(link, details)).rejects.toThrow();
    expect(await db.payment.findMany({ where: { paymentLinkId: link.id } })).toMatchObject([{ status: "FAILED", failureCode: "stripe_is_down" }]);
    const { reference } = await checkOut(link, details);
    await deliver(...stripe.pay(reference));
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
  });

  it("is blocked for a full group, a closed link and a country with no way to pay", async () => {
    const link = await newLink();
    const { request } = await checkOut(link);
    expect(await startCheckout(db, [], request)).toEqual({ ok: false, error: "noMethod" });
    await db.group.update({ where: { id: groupId }, data: { capacity: 1 } });
    await createStudentRow({}, groupId);
    expect(await startCheckout(db, getProviders(), request)).toEqual({ ok: false, error: "linkClosed" });
    await db.group.update({ where: { id: groupId }, data: { capacity: null } });
    await db.paymentLink.update({ where: { id: link.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await startCheckout(db, getProviders(), request)).toEqual({ ok: false, error: "linkClosed" });
  });
});

describe("paying", () => {
  it("activates the subscription, the student, the group and the link", async () => {
    const link = await newLink();
    const { reference, studentId, subscriptionId, paymentId } = await checkOut(link);
    const [completed, paid] = stripe.pay(reference) as [FakeEvent, FakeEvent];

    // Coming back from the checkout proves nothing, and neither does the first message.
    expect(await getCheckoutStatus(db, link.tokenHash, reference)).toMatchObject({ state: "waiting" });
    await deliver(completed);
    expect(await getCheckoutStatus(db, link.tokenHash, reference)).toMatchObject({ state: "waiting" });
    expect(await groupsOf(studentId)).toEqual([]);

    expect(await deliver(paid)).toEqual(["processed"]);
    const stripeSubscription = fakeSubscriptionOf(paymentId)!;
    expect(await paymentRow(paymentId)).toMatchObject({ status: "SUCCEEDED", reviewReason: null, paidAt: expect.any(Date) });
    expect(await subscriptionRow(subscriptionId)).toMatchObject({
      status: "ACTIVE",
      providerSubscriptionId: stripeSubscription.id,
      currentPeriodEnd: new Date(stripeSubscription.periodEnd * 1000),
    });
    expect(await studentRow(studentId)).toMatchObject({ status: "ACTIVE", stripeCustomerId: stripeSubscription.customer });
    expect(await groupsOf(studentId)).toEqual([groupId]);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID", studentId, usedAt: expect.any(Date) });
    expect(await db.auditLog.count({ where: { entityId: subscriptionId, action: "subscription.activated" } })).toBe(1);
    expect(stripeSubscription.status).toBe("active");
  });

  it("gives the same result when messages arrive in the wrong order or several times", async () => {
    const link = await newLink();
    const { reference, studentId, paymentId } = await checkOut(link);
    const [completed, paid] = stripe.pay(reference) as [FakeEvent, FakeEvent];
    expect(await deliver(paid, completed, paid)).toEqual(["processed", "processed", "duplicate"]);
    // Stripe can also send the same news as two different events.
    await deliver(stripe.event("invoice.paid", JSON.parse(paid.body).data.object));
    expect(await paymentRow(paymentId)).toMatchObject({ status: "SUCCEEDED" });
    expect(await db.payment.count({ where: { paymentLinkId: link.id } })).toBe(1);
    expect(await groupsOf(studentId)).toEqual([groupId]);
    expect(fakeSubscriptionOf(paymentId)?.status).toBe("active");
  });

  it("enrols once when the same message is delivered five times at once", async () => {
    const link = await newLink();
    const { reference, studentId, subscriptionId } = await checkOut(link);
    const [, paid] = stripe.pay(reference) as [FakeEvent, FakeEvent];
    const answers = await Promise.all(Array.from({ length: 5 }, () => send(paid)));
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    expect(await groupsOf(studentId)).toEqual([groupId]);
    expect(await db.auditLog.count({ where: { entityId: subscriptionId, action: "subscription.activated" } })).toBe(1);
  });

  it("copes with the form being sent again at the moment the payment is confirmed", async () => {
    for (let round = 0; round < 15; round++) {
      const link = await newLink();
      const details = person();
      const { reference, studentId, request } = await checkOut(link, details);
      const events = stripe.pay(reference);
      const again = async () => {
        const confirmed = await confirmJoin(db, link.tokenHash, details);
        if (confirmed.ok) await startCheckout(db, getProviders(), request);
      };
      const [first, second] = await Promise.all([...events.map(send), again(), again()]);
      expect([first?.status, second?.status]).toEqual([200, 200]);
      expect(await groupsOf(studentId)).toEqual([groupId]);
      expect(await db.payment.count({ where: { paymentLinkId: link.id, status: "SUCCEEDED" } })).toBe(1);
    }
  });

  it("refuses a wrong signature or a changed message, and saves nothing", async () => {
    const { reference, studentId } = await checkOut(await newLink());
    const [, paid] = stripe.pay(reference) as [FakeEvent, FakeEvent];
    const before = await db.webhookEvent.count();
    const attempts = [
      { ...paid, signature: "" },
      { ...paid, signature: paid.signature.replace(/v1=\w{8}/, "v1=00000000") },
      { ...paid, body: paid.body.replace('"amount_paid":2000000', '"amount_paid":1') },
    ];
    for (const attempt of attempts) expect((await send(attempt)).status).toBe(400);
    expect(await db.webhookEvent.count()).toBe(before);
    expect(await groupsOf(studentId)).toEqual([]);
  });

  it("never stores personal details from a message", async () => {
    const { reference } = await checkOut(await newLink());
    const events = stripe.pay(reference);
    expect(events.map(({ body }) => body).join()).toContain("Private Person");
    await deliver(...events);
    const saved = await db.webhookEvent.findMany({ where: { providerEventId: { in: events.map(({ id }) => id) } } });
    expect(saved).toHaveLength(2);
    expect(JSON.stringify(saved)).not.toMatch(/Private|@example|\+244|\/join\//);
  });

  it("ignores messages about things this app did not create", async () => {
    const foreign = stripe.event("invoice.paid", {
      id: "in_other", amount_due: 100, amount_paid: 100, currency: "eur", billing_reason: "manual", customer: null,
      parent: null, lines: { data: [] }, status_transitions: { paid_at: null },
    });
    expect(await deliver(foreign, stripe.event("customer.created", { id: "cus_1" }))).toEqual(["processed", "ignored"]);
  });

  it("keeps the link usable after an abandoned checkout", async () => {
    const link = await newLink();
    const details = person();
    const first = await checkOut(link, details);
    await deliver(...stripe.expire(first.reference));
    expect(await paymentRow(first.paymentId)).toMatchObject({ status: "EXPIRED" });
    expect(await getCheckoutStatus(db, link.tokenHash, first.reference)).toMatchObject({ state: "notPaid" });
    expect(await linkRow(link.id)).toMatchObject({ status: "OPENED" });

    const second = await checkOut(link, details);
    await deliver(...stripe.pay(second.reference));
    expect(await groupsOf(second.studentId)).toEqual([groupId]);
  });

  it("accepts a payment that was started before the link expired", async () => {
    const link = await newLink();
    const { reference, studentId } = await checkOut(link);
    await db.paymentLink.update({ where: { id: link.id }, data: { expiresAt: new Date(Date.now() - 1000), status: "EXPIRED" } });
    await deliver(...stripe.pay(reference));
    expect(await groupsOf(studentId)).toEqual([groupId]);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
  });

  it("accepts a student who comes back", async () => {
    const phone = PHONES.AO!();
    const known = await createStudentRow({ phone: `+244${phone}`, name: "Nome Certo", status: "INACTIVE" });
    const { reference } = await checkOut(await newLink(), person({ phone, name: "Outro Nome" }));
    await deliver(...stripe.pay(reference));
    // The manager compares the two names. The record is not changed by a visitor.
    expect(await studentRow(known.id)).toMatchObject({ status: "ACTIVE", name: "Nome Certo" });
  });
});

describe("payments that cannot give a place", () => {
  async function expectRefused(paymentId: string, reviewReason: string) {
    expect(await paymentRow(paymentId)).toMatchObject({ status: "SUCCEEDED", reviewReason });
    // Stripe must not charge again for something the student did not get.
    expect(fakeSubscriptionOf(paymentId)?.status).toBe("canceled");
    expect((await listPaymentsToReview(db)).map(({ id }) => id)).toContain(paymentId);
  }

  it("enrols only one of two people who pay the same link at once", async () => {
    const link = await newLink();
    const first = await checkOut(link, person({ name: "Primeira Pessoa" }));
    const second = await checkOut(link, person({ name: "Segunda Pessoa" }));
    expect(second.studentId).not.toBe(first.studentId);
    const events = [...stripe.pay(first.reference), ...stripe.pay(second.reference)];
    const answers = await Promise.all(events.map(send));
    expect(answers.every(({ status }) => status === 200)).toBe(true);

    const isFirst = (await groupsOf(first.studentId)).length === 1;
    const [winner, loser] = isFirst ? [first, second] : [second, first];
    expect(await groupsOf(winner.studentId)).toEqual([groupId]);
    expect(await groupsOf(loser.studentId)).toEqual([]);
    expect(await subscriptionRow(winner.subscriptionId)).toMatchObject({ status: "ACTIVE" });
    expect(await subscriptionRow(loser.subscriptionId)).toMatchObject({ status: "CANCELED" });
    expect(fakeSubscriptionOf(winner.paymentId)?.status).toBe("active");
    await expectRefused(loser.paymentId, "DUPLICATE_PAYMENT");
    // The link belongs to whoever paid first, with that person's details.
    const { name } = await studentRow(winner.studentId);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID", studentId: winner.studentId, confirmedName: name });
    expect(await getCheckoutStatus(db, link.tokenHash, loser.reference)).toMatchObject({ state: "review" });
  });

  it("closes the other checkouts as soon as one is paid", async () => {
    const link = await newLink();
    const first = await checkOut(link);
    const second = await checkOut(link);
    await deliver(...stripe.pay(second.reference));
    expect(stripe.sessions.get(first.reference)?.status).toBe("expired");
    expect(await paymentRow(first.paymentId)).toMatchObject({ status: "EXPIRED" });
  });

  it("flags a payment that arrives after the last place was taken", async () => {
    await db.group.update({ where: { id: groupId }, data: { capacity: 1 } });
    const [one, two] = [await checkOut(await newLink()), await checkOut(await newLink())];
    const events = [...stripe.pay(one.reference), ...stripe.pay(two.reference)];
    await Promise.all(events.map(send));
    expect(await db.groupMembership.count({ where: { groupId, leftAt: null } })).toBe(1);
    const loser = (await groupsOf(one.studentId)).length === 1 ? two : one;
    await expectRefused(loser.paymentId, "GROUP_FULL");
    expect(await studentRow(loser.studentId)).toMatchObject({ status: "PENDING" });
  });

  it("closes the checkout of a revoked link, and flags a payment that still arrives", async () => {
    const [closed, late] = [await newLink(), await newLink()];
    const first = await checkOut(closed);
    await revokeLink(db, actor, closed.id);
    await closeCheckouts(db, getProviders(), { paymentLinkId: closed.id });
    expect(stripe.sessions.get(first.reference)?.status).toBe("expired");

    const second = await checkOut(late);
    const events = stripe.pay(second.reference);
    await revokeLink(db, actor, late.id);
    await deliver(...events);
    await expectRefused(second.paymentId, "LINK_INACTIVE");
    expect(await linkRow(late.id)).toMatchObject({ status: "REVOKED", reviewReason: "LINK_INACTIVE" });
  });

  it("flags a different amount and a student who is already enrolled", async () => {
    const wrong = await checkOut(await newLink());
    await deliver(...stripe.pay(wrong.reference, { amount: 100 }));
    await expectRefused(wrong.paymentId, "AMOUNT_MISMATCH");
    expect(await paymentRow(wrong.paymentId)).toMatchObject({ amount: 100 });

    const details = person();
    const [one, two] = [await checkOut(await newLink(), details), await checkOut(await newLink(), details)];
    await deliver(...stripe.pay(one.reference), ...stripe.pay(two.reference));
    await expectRefused(two.paymentId, "ALREADY_ENROLLED");
    expect(await groupsOf(one.studentId)).toEqual([groupId]);
    expect(await subscriptionRow(one.subscriptionId)).toMatchObject({ status: "ACTIVE" });
  });

  it("tries again until the extra renewal is really cancelled", async () => {
    const link = await newLink();
    const [first, second] = [await checkOut(link), await checkOut(link)];
    const [, extra] = stripe.pay(second.reference) as [FakeEvent, FakeEvent];
    await deliver(...stripe.pay(first.reference));
    stripe.failNext = "/v1/subscriptions";
    // Retrieving the subscription to check its state works again, but it is still active.
    expect((await send(extra)).status).toBe(500);
    expect(fakeSubscriptionOf(second.paymentId)?.status).toBe("active");
    expect((await send(extra)).status).toBe(200);
    await expectRefused(second.paymentId, "DUPLICATE_PAYMENT");
  });

  it("leaves the list when the manager has dealt with it", async () => {
    const link = await newLink();
    const { reference, paymentId } = await checkOut(link);
    await deliver(...stripe.pay(reference, { amount: 100 }));
    expect(await linkRow(link.id)).toMatchObject({ reviewReason: "AMOUNT_MISMATCH" });
    expect(await resolvePayment(db, actor, paymentId)).toBe("ok");
    expect((await listPaymentsToReview(db)).map(({ id }) => id)).not.toContain(paymentId);
    expect(await linkRow(link.id)).toMatchObject({ reviewReason: null });
    expect(await resolvePayment(db, actor, paymentId)).toBe("notFound");
  });
});

describe("what the student sees after paying", () => {
  it("shows the WhatsApp invite only to the browser that paid, while the student is in the group", async () => {
    const { link, reference, studentId } = await enrolled();
    expect(await getCheckoutStatus(db, link.tokenHash, reference)).toMatchObject({
      state: "confirmed",
      groupName: "Group",
      whatsappInviteUrl: "https://chat.whatsapp.com/abc",
    });
    expect(await getCheckoutStatus(db, link.tokenHash, "cs_test_guess")).toBeNull();
    expect(await getCheckoutStatus(db, (await newLink()).tokenHash, reference)).toBeNull();
    expect(JSON.stringify(await getJoinPage(db, link.tokenHash))).not.toContain("whatsapp");
    await db.groupMembership.updateMany({ where: { studentId }, data: { leftAt: new Date() } });
    expect(await getCheckoutStatus(db, link.tokenHash, reference)).toMatchObject({ whatsappInviteUrl: null });
  });

  it("fills in the form again only for the browser that opened the checkout", async () => {
    const link = await newLink();
    const { reference } = await checkOut(link, person({ country: "PT", email: "volta@example.com" }));
    expect(await getJoinPage(db, link.tokenHash, reference)).toMatchObject({ name: "Ana Silva", email: "volta@example.com", country: "PT" });
    expect(await getJoinPage(db, link.tokenHash)).toMatchObject({ name: null, phone: null, email: null });
    // Once someone else uses the link, the first browser does not see their details.
    await checkOut(link, person({ email: "outra@example.com" }));
    expect(await getJoinPage(db, link.tokenHash, reference)).toMatchObject({ name: null, email: null });
  });
});

describe("automatic renewals", () => {
  it("extends the subscription, and a late older message does not shorten it", async () => {
    const { subscriptionId, stripeId } = await enrolled();
    const [second, third] = [stripe.renew(stripeId), stripe.renew(stripeId)];
    const end = new Date(stripe.subscriptions.get(stripeId)!.periodEnd * 1000);
    await deliver(third.invoice, second.invoice, second.invoice);
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "ACTIVE", currentPeriodEnd: end });
    const payments = await db.payment.findMany({ where: { subscriptionId } });
    expect(payments).toHaveLength(3);
    expect(payments.every(({ status, reviewReason }) => status === "SUCCEEDED" && !reviewReason)).toBe(true);
  });

  it("marks a refused card as overdue, and as active again after it is paid", async () => {
    const { subscriptionId, stripeId, studentId } = await enrolled();
    const failed = stripe.renew(stripeId, { paid: false });
    await deliver(failed.invoice, failed.updated);
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "PAST_DUE" });
    expect(await groupsOf(studentId)).toEqual([groupId]);
    const { id } = await db.payment.findFirstOrThrow({ where: { subscriptionId, status: "FAILED" } });

    const paid = stripe.renew(stripeId, { invoiceId: failed.invoiceId });
    // The old "overdue" message arrives last. What counts is the state at Stripe now.
    await deliver(paid.invoice, stripe.event("invoice.payment_failed", JSON.parse(failed.invoice.body).data.object));
    await deliver(stripe.event("customer.subscription.updated", JSON.parse(failed.updated.body).data.object));
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "ACTIVE" });
    expect(await paymentRow(id)).toMatchObject({ status: "SUCCEEDED" });
    expect(await db.payment.count({ where: { subscriptionId } })).toBe(2);
  });

  it("keeps the place until a cancellation takes effect", async () => {
    const { subscriptionId, stripeId, studentId } = await enrolled();
    await deliver(stripe.change(stripeId, { cancel_at_period_end: true }));
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    expect(await groupsOf(studentId)).toEqual([groupId]);

    await deliver(stripe.change(stripeId, { status: "canceled", ended_at: Math.floor(Date.now() / 1000), reason: "cancellation_requested" }));
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "CANCELED", canceledAt: expect.any(Date) });
    expect(await groupsOf(studentId)).toEqual([]);
    expect(await studentRow(studentId)).toMatchObject({ status: "INACTIVE" });
  });

  it("expires a subscription that Stripe gave up charging, but not the student's other one", async () => {
    const { subscriptionId, stripeId, studentId } = await enrolled();
    const other = await createGroupRow();
    await db.groupMembership.create({ data: { studentId, groupId: other.id } });
    await createSubscriptionRow({ studentId, groupId: other.id, planId: (await createPlanRow()).id });
    await deliver(stripe.change(stripeId, { status: "canceled", ended_at: Math.floor(Date.now() / 1000), reason: "payment_failed" }));
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "EXPIRED" });
    expect(await groupsOf(studentId)).toEqual([other.id]);
    expect(await studentRow(studentId)).toMatchObject({ status: "ACTIVE" });
  });

  it("flags a charge after the end, and a renewal with another amount", async () => {
    const ended = await enrolled();
    const late = stripe.renew(ended.stripeId);
    await db.subscription.update({ where: { id: ended.subscriptionId }, data: { status: "CANCELED", canceledAt: new Date() } });
    await deliver(late.invoice);
    expect(await db.payment.findFirstOrThrow({ where: { subscriptionId: ended.subscriptionId, reviewReason: { not: null } } })).toMatchObject({
      reviewReason: "SUBSCRIPTION_ENDED",
    });
    expect(stripe.subscriptions.get(ended.stripeId)?.status).toBe("canceled");

    const other = await enrolled();
    await deliver(stripe.renew(other.stripeId, { amount: 500 }).invoice);
    expect(await db.payment.findFirstOrThrow({ where: { subscriptionId: other.subscriptionId, amount: 500 } })).toMatchObject({
      reviewReason: "AMOUNT_MISMATCH",
    });
    // The student keeps the place while the manager checks it.
    expect(await subscriptionRow(other.subscriptionId)).toMatchObject({ status: "ACTIVE", amount: 2_000_000 });
    expect(stripe.subscriptions.get(other.stripeId)?.status).toBe("active");
  });

  it("records full refunds only", async () => {
    const { paymentId } = await enrolled();
    const { providerPaymentId } = await paymentRow(paymentId);
    await deliver(stripe.refund(providerPaymentId!, false));
    expect(await paymentRow(paymentId)).toMatchObject({ status: "SUCCEEDED" });
    await deliver(stripe.refund(providerPaymentId!));
    expect(await paymentRow(paymentId)).toMatchObject({ status: "REFUNDED" });
  });
});

describe("deactivating a student who pays automatically", () => {
  it("cancels the renewal at Stripe first, and changes nothing if that fails", async () => {
    const { studentId, stripeId, subscriptionId } = await enrolled();
    stripe.failNext = "/v1/subscriptions";
    expect(await deactivateStudent(db, getProviders(), actor, studentId)).toBe("automaticRenewal");
    expect(await groupsOf(studentId)).toEqual([groupId]);

    expect(await deactivateStudent(db, getProviders(), actor, studentId)).toBe("ok");
    expect(stripe.subscriptions.get(stripeId)?.status).toBe("canceled");
    expect(await subscriptionRow(subscriptionId)).toMatchObject({ status: "CANCELED" });
    expect(await studentRow(studentId)).toMatchObject({ status: "INACTIVE" });
  });

  it("still finishes when Stripe's own message arrives first", async () => {
    const { studentId, link } = await enrolled();
    const [provider] = getProviders();
    const slow = {
      ...provider!,
      cancelSubscription: async (reference: string) => {
        await provider!.cancelSubscription(reference);
        await deliver(stripe.change(reference, {}));
      },
    };
    expect(await deactivateStudent(db, [slow], actor, studentId)).toBe("ok");
    expect(await db.auditLog.count({ where: { entityId: studentId, action: "student.deactivated" } })).toBe(1);
    expect(await linkRow(link.id)).toMatchObject({ status: "PAID" });
  });
});
