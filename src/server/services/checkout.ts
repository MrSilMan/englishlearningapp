import { localeForCountry, type CountryCode } from "@/config/markets";
import type { Prisma } from "@/generated/prisma/client";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockLink } from "@/server/db/locks";
import { logger } from "@/server/logging/logger";
import type { PaymentProvider } from "@/server/payments/provider";
import { findMethods, findProvider, type Providers } from "@/server/payments/registry";
import { recordAudit } from "./audit";
import { joinInclude, joinState } from "./join";
import { priceForLink } from "./pricing";

/** Long enough to find a card. Stripe accepts from 30 minutes to 24 hours. */
const CHECKOUT_MINUTES = 60;
/** After this, a payment without a checkout was interrupted and is not coming back. */
const INTERRUPTED_AFTER_MS = 30_000;

export type CheckoutRequest = {
  linkId: string;
  /** From the form this visitor sent. The link may already hold someone else's details. */
  studentId: string;
  country: CountryCode;
  email: string;
  statusUrl: (reference: string) => string;
  cancelUrl: string;
};

export type CheckoutResult =
  /** `reference` proves later that this browser opened the checkout. */
  | { ok: true; url: string; reference: string }
  | { ok: false; error: "linkClosed" | "priceUnavailable" | "noMethod" };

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
      if (isCurrent && checkout.url && checkout.email === request.email) {
        return { ok: true, url: checkout.url, reference: checkout.reference };
      }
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

type Prepared = {
  ok: true;
  provider: PaymentProvider;
  payment: { id: string; checkoutSessionId: string | null; expiresAt: Date | null };
  subscriptionId: string;
  /** False when the price has changed since this checkout was opened. */
  isCurrent: boolean;
  charge: Pick<Parameters<PaymentProvider["startCheckout"]>[0], "method" | "amount" | "currency" | "interval" | "description">;
};

async function prepare(
  tx: DbOrTx,
  providers: Providers,
  { linkId, studentId, country }: CheckoutRequest,
): Promise<Prepared | { ok: false; error: "linkClosed" | "priceUnavailable" | "noMethod" }> {
  await lockLink(tx, linkId);
  const link = await tx.paymentLink.findUniqueOrThrow({ where: { id: linkId }, include: joinInclude });
  if (joinState(link) !== "open") return { ok: false, error: "linkClosed" };
  const price = priceForLink(link, link.plan.prices, country);
  if (!price.ok) return { ok: false, error: "priceUnavailable" };
  const [option] = findMethods(providers, country, price.currency);
  if (!option) {
    logger.warn("No payment method for this country", { linkId, country });
    return { ok: false, error: "noMethod" };
  }

  const { provider, support } = option;
  const { amount, currency } = price;
  const { method, renewalMode } = support;
  const charge = {
    method,
    amount,
    currency,
    interval: link.plan.interval,
    description: `${link.plan.name} – ${link.group.name}`,
  };

  const latest = await tx.payment.findFirst({
    where: { paymentLinkId: linkId, provider: provider.id, subscription: { studentId }, status: { in: ["PENDING", "PROCESSING"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (latest) {
    const isCurrent = latest.amount === amount && latest.currency === currency && latest.method === method;
    // Without a reference, the same form was sent twice: both requests must open the same checkout.
    const isJustStarted = isCurrent && Date.now() - latest.createdAt.getTime() < INTERRUPTED_AFTER_MS;
    if (latest.checkoutSessionId || isJustStarted) {
      return { ok: true, provider, payment: latest, subscriptionId: latest.subscriptionId, isCurrent, charge };
    }
    await tx.payment.update({ where: { id: latest.id }, data: { status: "EXPIRED" } });
  }

  // Another attempt to pay the same enrolment belongs to the same subscription.
  const terms = { amount, currency, renewalMode, planId: link.planId, groupId: link.groupId };
  const pending = await tx.subscription.findFirst({
    where: { studentId, status: "PENDING", payments: { some: { paymentLinkId: linkId } } },
    select: { id: true },
  });
  const subscription = pending
    ? await tx.subscription.update({ where: { id: pending.id }, data: terms })
    : await tx.subscription.create({ data: { studentId, ...terms } });
  const payment = await tx.payment.create({
    data: {
      subscriptionId: subscription.id,
      paymentLinkId: linkId,
      amount,
      currency,
      provider: provider.id,
      method,
      expiresAt: new Date(Date.now() + CHECKOUT_MINUTES * 60_000),
    },
  });
  await recordAudit(tx, {
    actorId: null,
    action: "checkout.started",
    entity: "Payment",
    entityId: payment.id,
    metadata: { linkId, subscriptionId: subscription.id },
  });
  return { ok: true, provider, payment, subscriptionId: subscription.id, isCurrent: true, charge };
}

async function openCheckout(
  db: Db,
  { provider, payment, subscriptionId, charge }: Prepared,
  { linkId, country, email, statusUrl, cancelUrl }: CheckoutRequest,
): Promise<CheckoutResult> {
  try {
    const { url, reference } = await provider.startCheckout({
      ...charge,
      paymentId: payment.id,
      subscriptionId,
      email,
      locale: localeForCountry(country),
      expiresAt: payment.expiresAt ?? new Date(Date.now() + CHECKOUT_MINUTES * 60_000),
      statusUrl,
      cancelUrl,
    });
    if (!url) throw new Error("The provider returned no checkout address");
    await db.payment.update({ where: { id: payment.id }, data: { checkoutSessionId: reference, status: "PENDING", failureCode: null } });
    logger.info("Checkout started", { linkId, paymentId: payment.id, provider: provider.id });
    return { ok: true, url, reference };
  } catch (error) {
    await db.payment.updateMany({
      where: { id: payment.id, status: "PENDING", checkoutSessionId: null },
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
  where: { paymentLinkId: string } | { subscription: { studentId: string } },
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
  | { state: "confirmed"; groupName: string; planName: string; whatsappInviteUrl: string | null; paidUntil: Date | null; timeZone: string }
  | { state: "waiting" | "review" | "notPaid" };

/**
 * What the student sees after the checkout. It needs both the link and the checkout reference, because
 * the WhatsApp invite is only for the person who paid, not for everyone who has the link.
 */
export async function getCheckoutStatus(
  db: DbOrTx,
  tokenHash: string,
  checkoutSessionId: string,
): Promise<(CheckoutStatus & { country: string }) | null> {
  const payment = await db.payment.findFirst({
    where: { checkoutSessionId, paymentLink: { tokenHash } },
    include: { subscription: { include: { plan: true, group: true, student: true } } },
  });
  if (!payment) return null;
  const { plan, group, student, ...subscription } = payment.subscription;
  const { country } = student;

  switch (payment.status) {
    case "PENDING":
    case "PROCESSING":
      return { state: "waiting", country };
    case "FAILED":
    case "EXPIRED":
      return { state: "notPaid", country };
  }
  if (payment.reviewReason || payment.status === "REFUNDED") return { state: "review", country };

  const isMember = await db.groupMembership.count({ where: { studentId: student.id, groupId: group.id, leftAt: null } });
  return {
    state: "confirmed",
    country,
    groupName: group.name,
    planName: plan.name,
    whatsappInviteUrl: isMember > 0 ? group.whatsappInviteUrl : null,
    paidUntil: subscription.currentPeriodEnd,
    timeZone: student.timeZone,
  };
}
