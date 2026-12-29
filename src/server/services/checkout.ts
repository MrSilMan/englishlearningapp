import { z } from "zod";
import { MARKETS, type CountryCode, type Locale } from "@/config/markets";
import { PaymentMethod, type LinkType, type Prisma, type Subscription } from "@/generated/prisma/client";
import { parsePhone } from "@/lib/phone";
import { fieldError } from "@/lib/validation";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockLink } from "@/server/db/locks";
import { logger } from "@/server/logging/logger";
import type { CheckoutInput, PaymentProvider } from "@/server/payments/provider";
import { findMethods, findProvider, findRenewalMethods, type MethodOption, type Providers } from "@/server/payments/registry";
import { recordAudit } from "./audit";
import { joinInclude, joinState } from "./join";
import { priceForLink } from "./pricing";
import { renewalState } from "./renewals";

/** After this, a payment without a checkout was interrupted and is not coming back. */
const INTERRUPTED_AFTER_MS = 30_000;

/**
 * How the student wants to pay. The number registered in Multicaixa Express can be another one:
 * left empty, it is the contact phone. That one is null when it has a problem of its own.
 */
export const paymentChoiceSchema = (contactPhone: string | null) =>
  z
    .object({
      method: z.enum(PaymentMethod).or(z.literal("").transform(() => null)),
      payerPhone: z.string().trim().max(40, fieldError("angolanPhone")),
    })
    .transform(({ method, payerPhone }, context) => {
      const phone = payerPhone || contactPhone;
      if (method !== "MULTICAIXA_EXPRESS" || !phone) return { method, payerPhone: null };
      const number = parsePhone(phone, "AO");
      if (number?.startsWith(`+${MARKETS.AO.callingCode}`)) return { method, payerPhone: number };
      context.addIssue({ code: "custom", path: ["payerPhone"], message: fieldError("angolanPhone") });
      return z.NEVER;
    });

export type CheckoutRequest = {
  linkId: string;
  /** From the form this visitor sent. The link may already hold someone else's details. */
  studentId: string;
  /** Decides the price and the methods of an enrolment. Null for a renewal, which keeps what was agreed. */
  country: CountryCode | null;
  locale: Locale;
  email: string | null;
  /** Null takes the first one offered in that country. */
  method: PaymentMethod | null;
  payerPhone: string | null;
  statusUrl: (reference: string) => string;
  cancelUrl: string;
};

export type CheckoutResult =
  /** `reference` proves later that this browser opened the checkout. */
  | { ok: true; url: string; reference: string }
  | { ok: false; error: CheckoutError };
type CheckoutError = "linkClosed" | "priceUnavailable" | "noMethod" | "methodUnavailable";

/**
 * Opens the page where the student pays, or returns to the one already open.
 * It does not reserve a place: the first confirmed payment gets it.
 */
export async function startCheckout(db: Db, providers: Providers, request: CheckoutRequest): Promise<CheckoutResult> {
  // The second round starts a new checkout after the old one was closed.
  for (let round = 0; round < 2; round++) {
    const prepared = await db.$transaction((tx) => prepare(tx, providers, request));
    if (!prepared.ok) return prepared;
    const { payment, provider, isCurrent } = prepared;
    if (!payment.checkoutSessionId) return openCheckout(db, prepared, request);

    const { checkoutSessionId } = payment;
    let checkout = await provider.getCheckout(checkoutSessionId);
    if (checkout.state === "open") {
      if (isCurrent && checkout.payer === (request.payerPhone ?? request.email)) return whereToPay(checkout, request);
      checkout = await provider.closeCheckout(checkoutSessionId);
    }
    if (checkout.state === "complete") {
      // Already paid, and the confirmation is on its way. Paying again would charge the student twice.
      return { ok: true, url: request.statusUrl(checkout.reference), reference: checkout.reference };
    }
    await db.payment.updateMany({
      where: { id: payment.id, status: { in: ["PENDING", "PROCESSING"] } },
      data: { status: "EXPIRED" },
    });
  }
  throw new Error("Could not replace the open checkout");
}

/** The provider's page, or our own when the student approves the payment in an app. */
const whereToPay = ({ url, reference }: { url: string | null; reference: string }, { statusUrl }: CheckoutRequest) =>
  ({ ok: true, url: url ?? statusUrl(reference), reference }) as const;

type Prepared = {
  ok: true;
  provider: PaymentProvider;
  payment: { id: string; checkoutSessionId: string | null };
  subscriptionId: string;
  /** False when the price or the chosen method has changed since this checkout was opened. */
  isCurrent: boolean;
  charge: Pick<CheckoutInput, "method" | "renewalMode" | "amount" | "currency" | "interval" | "description" | "expiresAt">;
};

async function prepare(
  tx: DbOrTx,
  providers: Providers,
  { linkId, studentId, country, method: chosen }: CheckoutRequest,
): Promise<Prepared | { ok: false; error: CheckoutError }> {
  await lockLink(tx, linkId);
  const link = await tx.paymentLink.findUniqueOrThrow({
    where: { id: linkId },
    include: { ...joinInclude, subscription: true },
  });
  const offer = link.type === "RENEWAL" ? offerRenewal(link, providers, studentId) : offerPlace(link, providers, country);
  if (!offer.ok) return offer;
  const { price, options, renewed } = offer;
  if (options.length === 0) {
    logger.warn("No payment method for this country", { linkId, country });
    return { ok: false, error: "noMethod" };
  }
  const option = options.find(({ support }) => chosen === null || support.method === chosen);
  if (!option) return { ok: false, error: "methodUnavailable" };

  const { provider, support } = option;
  const { amount, currency } = price;
  const { method, renewalMode, minutesToPay } = support;
  const charge = {
    method,
    renewalMode,
    amount,
    currency,
    interval: link.plan.interval,
    description: `${link.plan.name} – ${link.group.name}`,
    expiresAt: new Date(Date.now() + minutesToPay * 60_000),
  };

  const latest = await tx.payment.findFirst({
    where: { paymentLinkId: linkId, subscription: { studentId }, status: { in: ["PENDING", "PROCESSING"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: { subscription: { select: { renewalMode: true } } },
  });
  if (latest) {
    const isCurrent =
      latest.amount === amount &&
      latest.currency === currency &&
      latest.method === method &&
      latest.subscription.renewalMode === renewalMode;
    // Another method can belong to another provider, which has to close its own checkout.
    const latestProvider = findProvider(providers, latest.provider);
    // Without a reference, the same form was sent twice: both requests must open the same checkout.
    const isJustStarted = isCurrent && Date.now() - latest.createdAt.getTime() < INTERRUPTED_AFTER_MS;
    if (latestProvider && (latest.checkoutSessionId || isJustStarted)) {
      // The same request must be repeated exactly, or the provider refuses it.
      const expiresAt = latest.expiresAt ?? charge.expiresAt;
      const { subscriptionId } = latest;
      return { ok: true, provider: latestProvider, payment: latest, subscriptionId, isCurrent, charge: { ...charge, expiresAt } };
    }
    await tx.payment.update({ where: { id: latest.id }, data: { status: "EXPIRED" } });
  }

  const terms = { studentId, amount, currency, renewalMode, planId: link.planId, groupId: link.groupId };
  const subscription = renewed ?? (await preparePendingSubscription(tx, linkId, terms));
  const payment = await tx.payment.create({
    data: {
      subscriptionId: subscription.id,
      paymentLinkId: linkId,
      amount,
      currency,
      provider: provider.id,
      method,
      expiresAt: charge.expiresAt,
    },
  });
  await recordAudit(tx, {
    actorId: null,
    action: "checkout.started",
    entity: "Payment",
    entityId: payment.id,
    metadata: { linkId, subscriptionId: subscription.id, method },
  });
  return { ok: true, provider, payment, subscriptionId: subscription.id, isCurrent: true, charge };
}

type CheckedLink = Prisma.PaymentLinkGetPayload<{ include: typeof joinInclude & { subscription: true } }>;
type Offer =
  | { ok: true; price: { amount: number; currency: string }; options: MethodOption[]; renewed: Subscription | null }
  | { ok: false; error: CheckoutError };

/** A place in the group, at the price of the student's country. */
function offerPlace(link: CheckedLink, providers: Providers, country: CountryCode | null): Offer {
  if (joinState(link) !== "open") return { ok: false, error: "linkClosed" };
  if (!country) return { ok: false, error: "priceUnavailable" };
  const price = priceForLink(link, link.plan.prices, country);
  if (!price.ok) return { ok: false, error: "priceUnavailable" };
  return { ok: true, price, options: findMethods(providers, country, price.currency), renewed: null };
}

/** One more period at the agreed price. A full group or an inactive plan does not matter. */
function offerRenewal(link: CheckedLink, providers: Providers, studentId: string): Offer {
  const { subscription } = link;
  if (!subscription || link.studentId !== studentId || renewalState(link) !== "open") return { ok: false, error: "linkClosed" };
  return { ok: true, price: subscription, options: findRenewalMethods(providers, subscription.currency), renewed: subscription };
}

/** Another attempt to pay the same enrolment belongs to the same subscription. */
async function preparePendingSubscription(tx: DbOrTx, linkId: string, terms: Prisma.SubscriptionUncheckedCreateInput) {
  const pending = await tx.subscription.findFirst({
    where: { studentId: terms.studentId, status: "PENDING", payments: { some: { paymentLinkId: linkId } } },
    select: { id: true },
  });
  return pending
    ? tx.subscription.update({ where: { id: pending.id }, data: terms })
    : tx.subscription.create({ data: terms });
}

async function openCheckout(
  db: Db,
  { provider, payment, subscriptionId, charge }: Prepared,
  request: CheckoutRequest,
): Promise<CheckoutResult> {
  const { linkId, locale, email, payerPhone, statusUrl, cancelUrl } = request;
  const { id } = payment;
  try {
    const checkout = await provider.startCheckout({
      ...charge,
      paymentId: id,
      subscriptionId,
      email,
      payerPhone,
      locale,
      statusUrl,
      cancelUrl,
    });
    // The student may have answered in the app already, so the status is left as it is.
    await db.payment.update({ where: { id }, data: { checkoutSessionId: checkout.reference } });
    // Only the same request sent twice, where the other one could not reach the provider, is open again.
    await db.payment.updateMany({
      where: { id, status: "FAILED", failureCode: { not: "rejected" } },
      data: { status: "PENDING", failureCode: null },
    });
    logger.info("Checkout started", { linkId, paymentId: id, provider: provider.id, method: charge.method });
    return whereToPay(checkout, request);
  } catch (error) {
    await db.payment.updateMany({
      where: { id, status: "PENDING", checkoutSessionId: null },
      data: { status: "FAILED", failureCode: failureCode(error) },
    });
    throw error;
  }
}

/** A short code from the provider, for example "amount_too_small". Never its message, which can hold personal data. */
function failureCode(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  return typeof code === "string" ? code.slice(0, 64) : "unavailable";
}

/**
 * Closes checkouts nobody should pay any more, for example after a link is revoked.
 * It never fails: a payment that still arrives is not accepted and goes to the manager.
 */
export async function closeCheckouts(
  db: DbOrTx,
  providers: Providers,
  where: { paymentLinkId: string } | { subscriptionId: string } | { subscription: { studentId: string } },
): Promise<void> {
  const open = await db.payment.findMany({
    where: { ...where, status: "PENDING", checkoutSessionId: { not: null } } satisfies Prisma.PaymentWhereInput,
    select: { id: true, provider: true, checkoutSessionId: true },
  });
  for (const { id, provider: providerId, checkoutSessionId } of open) {
    const provider = findProvider(providers, providerId);
    if (!provider || !checkoutSessionId) continue;
    try {
      const { state } = await provider.closeCheckout(checkoutSessionId);
      if (state === "expired") {
        await db.payment.updateMany({ where: { id, status: "PENDING" }, data: { status: "EXPIRED" } });
      }
    } catch (error) {
      logger.warn("Could not close a checkout", { paymentId: id, error });
    }
  }
}

export type CheckoutStatus =
  | { state: "confirmed"; type: LinkType; groupName: string; planName: string; whatsappInviteUrl: string | null; paidUntil: Date | null; timeZone: string }
  | { state: "waiting"; method: PaymentMethod; amount: number; currency: string; expiresAt: Date | null; timeZone: string }
  | { state: "notPaid"; reason: "rejected" | "timedOut" | null }
  | { state: "review"; type: LinkType };

/**
 * What the student sees after the checkout. It needs both the link and the checkout reference, because
 * the WhatsApp invite is only for the person who paid, not for everyone who has the link. A renewal has
 * no invite, so the reference is enough: the manager may have replaced its link in the meantime.
 */
export async function getCheckoutStatus(
  db: DbOrTx,
  paymentLink: { tokenHash: string } | { type: "RENEWAL"; studentId?: string },
  checkoutSessionId: string,
): Promise<(CheckoutStatus & { country: string }) | null> {
  const payment = await db.payment.findFirst({
    where: { checkoutSessionId, paymentLink },
    include: {
      subscription: { include: { plan: true, group: true, student: true } },
      paymentLink: { select: { type: true } },
    },
  });
  if (!payment) return null;
  const type = payment.paymentLink?.type ?? "ENROLMENT";
  const { plan, group, student, ...subscription } = payment.subscription;
  const { country, timeZone } = student;

  switch (payment.status) {
    case "PENDING":
    case "PROCESSING": {
      const { method, amount, currency, expiresAt } = payment;
      return { state: "waiting", country, method, amount, currency, expiresAt, timeZone };
    }
    case "FAILED":
      return { state: "notPaid", country, reason: payment.failureCode === "rejected" ? "rejected" : null };
    case "EXPIRED":
      return { state: "notPaid", country, reason: payment.method === "CARD" ? null : "timedOut" };
  }
  if (payment.reviewReason || payment.status === "REFUNDED") return { state: "review", type, country };

  const isMember =
    type === "ENROLMENT" &&
    (await db.groupMembership.count({ where: { studentId: student.id, groupId: group.id, leftAt: null } })) > 0;
  return {
    state: "confirmed",
    type,
    country,
    groupName: group.name,
    planName: plan.name,
    whatsappInviteUrl: isMember ? group.whatsappInviteUrl : null,
    paidUntil: subscription.currentPeriodEnd,
    timeZone,
  };
}
