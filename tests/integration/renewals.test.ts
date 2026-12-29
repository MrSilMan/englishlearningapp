import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { shareRenewal } from "@/app/(manager)/painel/share-renewal";
import type { Locale } from "@/config/markets";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { hashToken } from "@/server/links/token";
import { createMulticaixaMock } from "@/server/payments/multicaixa-mock";
import { getProviders } from "@/server/payments/registry";
import { getRedis } from "@/server/redis/client";
import { getCheckoutStatus, startCheckout } from "@/server/services/checkout";
import { getJoinPage } from "@/server/services/join";
import { listPaymentsToReview } from "@/server/services/payments";
import {
  createRenewalAddress,
  createRenewalLinks,
  findRenewalLink,
  getRenewalOffer,
  getRenewalPage,
  listRenewals,
} from "@/server/services/renewals";
import { deactivateStudent } from "@/server/services/students";
import { receiveEvent } from "@/server/services/webhooks";
import { FakeStripe } from "../fake-stripe/fake-stripe";
import { createSale, deliver, linkRow, paymentRow, studentRow, subscriptionRow, urls } from "./checkout-helpers";
import { createManager, createStudentRow, createSubscriptionRow } from "./factories";

// Only the message needs Next.js, and it is checked with the real translations.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getTranslations: async ({ locale, namespace }: { locale: Locale; namespace: "renewals" }) =>
      createTranslator({ locale, namespace, messages: (await import(`../../messages/${locale}.json`)).default }),
  };
});

const db = getDb();
const stripe = new FakeStripe();
const mock = createMulticaixaMock({ redis: getRedis });
const providers = [mock, ...getProviders().filter(({ id }) => id === "STRIPE")];
const DAY = 86_400_000;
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
afterAll(async () => {
  await stripe.close();
  await getPool().end();
  getRedis().disconnect();
});

type Changes = Parameters<typeof createSubscriptionRow>[1] & { country?: "AO" | "BR" };

/** A student who pays each period, whose period ends in `days` days. */
async function subscribe(days: number, { country = "AO", ...changes }: Changes = {}) {
  const student = await createStudentRow(
    country === "BR" ? { country, locale: "pt-BR", timeZone: "America/Sao_Paulo", phone: `+55119${Math.random().toString().slice(2, 10)}` } : {},
    sale.groupId,
  );
  const price = country === "BR" ? { amount: 12_000, currency: "BRL" } : {};
  const currentPeriodEnd = inDays(days);
  const period = { currentPeriodStart: inDays(days - 30), currentPeriodEnd };
  const subscription = await createSubscriptionRow({ studentId: student.id, ...sale }, { ...price, ...period, ...changes });
  return { studentId: student.id, subscriptionId: subscription.id, currentPeriodEnd };
}
type Subscribed = Awaited<ReturnType<typeof subscribe>>;

const linksOf = ({ subscriptionId }: Subscribed) => db.paymentLink.findMany({ where: { subscriptionId } });

/** What the renewal page does. Pays with Pix in Brazil and with Multicaixa Express in Angola. */
async function renew({ studentId, subscriptionId }: Subscribed) {
  const link = await findRenewalLink(db, studentId, subscriptionId);
  if (!link) throw new Error("Nothing to renew");
  const { currency } = await subscriptionRow(subscriptionId);
  const choice = currency === "BRL" ? { method: "PIX", payerPhone: null } as const : { method: "MULTICAIXA_EXPRESS", payerPhone: "+244923456789" } as const;
  const request = { linkId: link.id, studentId, country: null, locale: "pt-PT" as const, email: null, ...choice, ...urls };
  const checkout = await startCheckout(db, providers, request);
  if (!checkout.ok) throw new Error(checkout.error);
  const payment = await db.payment.findUniqueOrThrow({ where: { checkoutSessionId: checkout.reference } });
  return { ...checkout, linkId: link.id, request, paymentId: payment.id };
}

/** The student approves in the app, and the signed message arrives. */
async function approve(reference: string, times = 1) {
  const callback = await mock.decide(reference, "approved");
  const message = mock.readWebhook(callback.body, new Headers(callback.headers));
  if (!message?.event) throw new Error("Not a valid message");
  const results = [];
  for (let time = 0; time < times; time++) results.push(await receiveEvent(db, providers, mock, message.event));
  return results;
}

describe("renewal links", () => {
  it("are created 5 days before the due date, once, only for students who pay each period", async () => {
    const due = await subscribe(4.9);
    const overdue = await subscribe(-10, { status: "PAST_DUE" });
    const others = [
      await subscribe(5.1),
      await subscribe(2, { renewalMode: "AUTOMATIC" }),
      await subscribe(2, { cancelAtPeriodEnd: true }),
      await subscribe(-1, { status: "CANCELED" }),
      await subscribe(2, { status: "PENDING" }),
    ];
    await Promise.all([createRenewalLinks(db), createRenewalLinks(db)]);
    await createRenewalLinks(db);

    const links = await linksOf(due);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ type: "RENEWAL", status: "PENDING", tokenHash: null, createdById: null, renewalForEnd: due.currentPeriodEnd });
    expect(links[0]!.expiresAt).toEqual(new Date(due.currentPeriodEnd.getTime() + 30 * DAY));
    expect(await linksOf(overdue)).toHaveLength(1);
    for (const other of others) expect(await linksOf(other)).toEqual([]);

    // The most urgent first. A student who cancels no longer appears.
    expect((await listRenewals(db)).map(({ student, state, isOverdue }) => [student.id, state, isOverdue])).toEqual([
      [overdue.studentId, "toSend", true],
      [due.studentId, "toSend", false],
    ]);
    await db.subscription.update({ where: { id: overdue.subscriptionId }, data: { cancelAtPeriodEnd: true } });
    expect(await listRenewals(db)).toHaveLength(1);
  });

  it("get an address only when the manager sends them, and a new one replaces it", async () => {
    const due = await subscribe(3);
    await createRenewalLinks(db);
    const { id } = (await linksOf(due))[0]!;
    const send = async () => {
      const result = await createRenewalAddress(db, actor, id);
      if (!result.ok) throw new Error(result.error);
      return result.renewal;
    };
    const first = await send();
    expect((await linkRow(id)).tokenHash).toBe(hashToken(first.token));
    expect(JSON.stringify(await db.auditLog.findMany({ where: { entityId: id } }))).not.toContain(first.token);
    expect((await listRenewals(db))[0]).toMatchObject({ state: "created" });

    await db.paymentLink.update({ where: { id }, data: { status: "OPENED", openedAt: new Date() } });
    expect((await listRenewals(db))[0]).toMatchObject({ state: "opened" });
    const second = await send();
    expect(await getRenewalPage(db, hashToken(first.token))).toBeNull();
    expect(await getRenewalPage(db, hashToken(second.token))).toMatchObject({ state: "open", linkId: id });
    expect(await linkRow(id)).toMatchObject({ status: "PENDING", openedAt: null });
    // It is not an enrolment link.
    expect(await getJoinPage(db, hashToken(second.token))).toBeNull();

    expect(await createRenewalAddress(db, actor, "missing")).toEqual({ ok: false, error: "notFound" });
    await deactivateStudent(db, providers, actor, due.studentId);
    expect(await createRenewalAddress(db, actor, id)).toEqual({ ok: false, error: "linkClosed" });
    expect(await getRenewalPage(db, hashToken(second.token))).toMatchObject({ state: "closed" });
  });

  it("come with a WhatsApp message in the student's language, with the date on the student's calendar", async () => {
    const renewal = {
      token: "TOKEN", name: "Ana", phone: "+5511987654321", country: "BR", timeZone: "America/Sao_Paulo",
      groupName: "Turma A", amount: 12_000, currency: "BRL",
    };
    const share = async (dueAt: Date, changes = {}) => {
      const { url, whatsappUrl } = await shareRenewal({ ...renewal, dueAt, ...changes });
      const link = new URL(whatsappUrl);
      return { url, to: link.pathname, message: link.searchParams.get("text")!.replace(/\u00a0/g, " ") };
    };
    // 1 March at 01:00 UTC is still 28 February in São Paulo.
    const future = await share(new Date("2099-03-01T01:00:00Z"));
    expect(future.url).toBe("http://localhost:3000/renovar/TOKEN");
    expect(future.to).toBe("/5511987654321");
    expect(future.message).toContain("Olá, Ana! A sua assinatura do grupo Turma A na NewFluent termina em 28 de fevereiro de 2099.");
    expect(future.message).toContain(`renove por R$ 120,00 neste link:\n\n${future.url}`);

    const late = await share(new Date("2026-01-10T12:00:00Z"), { country: "AO", timeZone: "Africa/Luanda", amount: 2_000_000, currency: "AOA" });
    expect(late.message).toContain("A sua subscrição do grupo Turma A na NewFluent terminou em 10 de janeiro de 2026.");
    expect(late.message).toMatch(/renove por 20\s000,00\sKz/);
  });
});

describe("paying a renewal", () => {
  it("before the due date adds a full period to it, whatever the plan and the group are like now", async () => {
    const student = await subscribe(4, { billingAnchorDay: 31, amount: 1_500_000 });
    // The price, the plan and the group changed after the student joined.
    await db.planPrice.updateMany({ where: { planId: sale.planId }, data: { amount: 9_900_000 } });
    await db.plan.update({ where: { id: sale.planId }, data: { active: false } });
    await db.group.update({ where: { id: sale.groupId }, data: { capacity: 1 } });

    const offer = await getRenewalOffer(db, student.studentId, student.subscriptionId);
    const { reference, paymentId, linkId } = await renew(student);
    expect(await paymentRow(paymentId)).toMatchObject({ amount: 1_500_000, currency: "AOA", status: "PENDING", paymentLinkId: linkId });
    expect((await subscriptionRow(student.subscriptionId)).currentPeriodEnd).toEqual(student.currentPeriodEnd);

    expect(await approve(reference, 2)).toEqual(["processed", "duplicate"]);
    const { currentPeriodStart, currentPeriodEnd, ...subscription } = await subscriptionRow(student.subscriptionId);
    expect(subscription).toMatchObject({ status: "ACTIVE", billingAnchorDay: 31, amount: 1_500_000 });
    expect(currentPeriodStart).toEqual(student.currentPeriodEnd);
    expect(currentPeriodEnd!.getTime()).toBeGreaterThanOrEqual(student.currentPeriodEnd.getTime() + 28 * DAY);
    expect(currentPeriodEnd).toEqual(offer!.paidUntil);
    expect(await linkRow(linkId)).toMatchObject({ status: "PAID" });
    expect(await db.payment.count({ where: { subscriptionId: student.subscriptionId } })).toBe(1);
    expect(await listRenewals(db)).toEqual([]);

    // The next one is prepared only when its own due date is near.
    await createRenewalLinks(db);
    expect(await linksOf(student)).toHaveLength(1);
    expect(await findRenewalLink(db, student.studentId, student.subscriptionId)).toBeNull();
    const status = await getCheckoutStatus(db, { type: "RENEWAL" }, reference);
    expect(status).toMatchObject({ state: "confirmed", type: "RENEWAL", whatsappInviteUrl: null, paidUntil: currentPeriodEnd });
  });

  it.each([
    ["during the grace period continues from the due date", -2, "ACTIVE" as const, true],
    ["after it starts again on the day of the payment", -12, "PAST_DUE" as const, false],
  ])("%s", async (_name, days, status, continues) => {
    const student = await subscribe(days, { status, country: "BR" });
    const { reference } = await renew(student);
    await deliver(...stripe.pay(reference));
    const { currentPeriodStart, currentPeriodEnd, ...subscription } = await subscriptionRow(student.subscriptionId);
    expect(subscription).toMatchObject({ status: "ACTIVE", renewalMode: "MANUAL" });
    if (continues) expect(currentPeriodStart).toEqual(student.currentPeriodEnd);
    else expect(Date.now() - currentPeriodStart!.getTime()).toBeLessThan(60_000);
    expect(currentPeriodEnd!.getTime()).toBeGreaterThan(Date.now() + 25 * DAY);
  });

  it("does not show the student's email to whoever has the link", async () => {
    const { reference } = await renew(await subscribe(1, { country: "BR" }));
    expect(stripe.sessions.get(reference)!.params).not.toHaveProperty("customer_email");
    const { offer, state } = (await getRenewalPage(db, (await sendAny()).tokenHash))!;
    expect(state).toBe("open");
    expect(JSON.stringify(offer)).not.toMatch(/Student|@|\+55/);
  });
  async function sendAny() {
    const [renewal] = await listRenewals(db);
    const result = await createRenewalAddress(db, actor, renewal!.id);
    if (!result.ok) throw new Error(result.error);
    return { tokenHash: hashToken(result.renewal.token) };
  }

  it("a second payment for the same period is flagged and adds no time", async () => {
    const student = await subscribe(2, { country: "BR" });
    const first = await renew(student);
    // Another tab kept the first code open while the student started again.
    await db.payment.update({ where: { id: first.paymentId }, data: { status: "EXPIRED" } });
    const second = await renew(student);
    expect(second.reference).not.toBe(first.reference);
    await deliver(...stripe.pay(second.reference));
    const { currentPeriodEnd } = await subscriptionRow(student.subscriptionId);
    await deliver(...stripe.pay(first.reference));
    expect((await subscriptionRow(student.subscriptionId)).currentPeriodEnd).toEqual(currentPeriodEnd);
    expect(await listPaymentsToReview(db)).toMatchObject([{ id: first.paymentId, reviewReason: "DUPLICATE_PAYMENT" }]);
    expect(await getCheckoutStatus(db, { type: "RENEWAL" }, first.reference)).toMatchObject({ state: "review", type: "RENEWAL" });
  });

  it("after the subscription ended is flagged, and does not bring the student back", async () => {
    const student = await subscribe(-5, { country: "BR", status: "PAST_DUE" });
    const { reference, paymentId, request } = await renew(student);
    await db.subscription.update({ where: { id: student.subscriptionId }, data: { status: "EXPIRED", canceledAt: new Date() } });
    expect(await startCheckout(db, providers, request)).toEqual({ ok: false, error: "linkClosed" });
    await deliver(...stripe.pay(reference));
    expect(await paymentRow(paymentId)).toMatchObject({ status: "SUCCEEDED", reviewReason: "SUBSCRIPTION_ENDED" });
    expect((await subscriptionRow(student.subscriptionId)).status).toBe("EXPIRED");
  });

  it("with a different amount keeps the place and asks the manager to check", async () => {
    const student = await subscribe(2, { country: "BR" });
    const { reference, paymentId } = await renew(student);
    await deliver(...stripe.pay(reference, { amount: 100 }));
    expect(await paymentRow(paymentId)).toMatchObject({ amount: 100, reviewReason: "AMOUNT_MISMATCH" });
    expect((await subscriptionRow(student.subscriptionId)).currentPeriodStart).toEqual(student.currentPeriodEnd);
  });

  it("a refused payment changes nothing, and the same link can be used again", async () => {
    const student = await subscribe(2);
    const first = await renew(student);
    const callback = await mock.decide(first.reference, "rejected");
    await receiveEvent(db, providers, mock, mock.readWebhook(callback.body, new Headers(callback.headers))!.event!);
    expect(await getCheckoutStatus(db, { type: "RENEWAL" }, first.reference)).toMatchObject({ state: "notPaid", reason: "rejected" });
    expect((await subscriptionRow(student.subscriptionId)).currentPeriodEnd).toEqual(student.currentPeriodEnd);
    const second = await renew(student);
    expect(second.linkId).toBe(first.linkId);
    await approve(second.reference);
    expect(await linkRow(first.linkId)).toMatchObject({ status: "PAID" });
  });

  it("means the student wants to stay, even after cancelling", async () => {
    const student = await subscribe(2, { cancelAtPeriodEnd: true });
    await approve((await renew(student)).reference);
    expect(await subscriptionRow(student.subscriptionId)).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false });
    expect((await studentRow(student.studentId)).status).toBe("ACTIVE");
  });

  it("belongs to one student: nobody else can use the link or see the payment", async () => {
    const student = await subscribe(2);
    const other = await subscribe(2);
    const { request, reference } = await renew(student);
    expect(await findRenewalLink(db, other.studentId, student.subscriptionId)).toBeNull();
    expect(await getRenewalOffer(db, other.studentId, student.subscriptionId)).toBeNull();
    expect(await startCheckout(db, providers, { ...request, studentId: other.studentId })).toEqual({ ok: false, error: "linkClosed" });
    expect(await getCheckoutStatus(db, { type: "RENEWAL", studentId: other.studentId }, reference)).toBeNull();
    expect(await getCheckoutStatus(db, { type: "RENEWAL", studentId: student.studentId }, reference)).toMatchObject({ state: "waiting" });
  });
});
