import { isCountryCode, MARKETS } from "@/config/markets";
import type { PaymentProviderId, Prisma, ReviewReason, SubscriptionStatus } from "@/generated/prisma/client";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockGroups, lockLink, lockStudents } from "@/server/db/locks";
import { logger } from "@/server/logging/logger";
import type { PaymentNotice } from "@/server/payments/provider";
import { recordAudit } from "./audit";
import { getBillingPolicy } from "./billing-policy";
import { firstPeriod, renewalPeriod } from "./periods";

type Notice<Kind extends PaymentNotice["kind"]> = Extract<PaymentNotice, { kind: Kind }>;

/** Work for the provider after the change is saved. Safe to repeat. */
export type FollowUp = {
  /** A renewal that must stop, because its payment was not accepted. */
  cancelSubscription?: string;
  /** Other checkouts of this link are no longer needed. */
  closeCheckouts?: { paymentLinkId: string };
};

/**
 * Applies a verified message from a provider. Every branch gives the same result when the message is
 * repeated or arrives out of order, because it looks at what is saved and not at what came before.
 */
export async function applyNotice(tx: DbOrTx, provider: PaymentProviderId, notice: PaymentNotice): Promise<FollowUp> {
  switch (notice.kind) {
    case "paid":
      return applyPaid(tx, provider, notice);
    case "failed":
      return applyFailed(tx, provider, notice);
    case "subscriptionChanged":
      return applySubscriptionChange(tx, notice);
    case "checkoutCompleted":
      await tx.payment.updateMany({
        where: { id: notice.paymentId, provider, status: "PENDING" },
        data: { status: "PROCESSING" },
      });
      return {};
    case "checkoutClosed": {
      const { paymentId, status, failureCode } = notice;
      const { count } = await tx.payment.updateMany({
        where: { id: paymentId, provider, status: { in: ["PENDING", "PROCESSING"] } },
        data: { status, failureCode },
      });
      if (count > 0) logger.info("Payment not completed", { paymentId, status, failureCode });
      return {};
    }
    case "refunded":
      await tx.payment.updateMany({
        where: { provider, providerPaymentId: { in: notice.providerPaymentIds }, status: "SUCCEEDED" },
        data: { status: "REFUNDED" },
      });
      return {};
  }
}

const isSettled = (payment: { status: string }) => payment.status === "SUCCEEDED" || payment.status === "REFUNDED";

async function applyPaid(tx: DbOrTx, provider: PaymentProviderId, notice: Notice<"paid">): Promise<FollowUp> {
  const found = await tx.payment.findFirst({
    where: { id: notice.paymentId, provider },
    select: { paymentLinkId: true, subscription: { select: { studentId: true, groupId: true } } },
  });
  if (!found) {
    logger.warn("Payment for an unknown checkout", { provider, providerPaymentId: notice.providerPaymentId });
    return {};
  }
  const { studentId, groupId } = found.subscription;
  const [group] = await lockGroups(tx, [groupId]);
  const [student] = await lockStudents(tx, [studentId]);
  if (found.paymentLinkId) await lockLink(tx, found.paymentLinkId);
  if (!group || !student) throw new Error("Subscription without a group or student");

  // Read again: nothing below can change until this transaction ends.
  const first = await tx.payment.findUniqueOrThrow({
    where: { id: notice.paymentId },
    include: firstPaymentInclude,
  });
  const saved = await tx.payment.findUnique({
    where: { provider_providerPaymentId: { provider, providerPaymentId: notice.providerPaymentId } },
  });
  const { subscription, paymentLink: link } = first;

  if (saved && isSettled(saved)) {
    // Repeated message: nothing to save, but the work after it may not have finished last time.
  } else if (!isSettled(first) && link?.type === "RENEWAL") {
    await applyManualRenewal(tx, notice, first, link);
  } else if (!isSettled(first) && (notice.isFirst || subscription.currentPeriodStart === null)) {
    const reason = await findEnrolmentProblem(tx, { notice, first, group, student });
    await savePaid(tx, notice, first, reason);
    if (reason) {
      if (subscription.status === "PENDING") {
        await tx.subscription.update({
          where: { id: subscription.id },
          data: { status: "CANCELED", canceledAt: new Date() },
        });
      }
      if (link) await tx.paymentLink.update({ where: { id: link.id }, data: { reviewReason: reason } });
      await reportProblem(tx, first.id, reason);
    } else {
      await enrol(tx, notice, first);
    }
  } else {
    await applyRenewal(tx, notice, { first, saved });
  }

  if (notice.renewal) {
    // The provider may only keep charging for the subscription this student really has.
    const { providerSubscriptionId } = notice.renewal;
    const isAccepted = await tx.subscription.count({
      where: { id: subscription.id, providerSubscriptionId, status: { in: ["ACTIVE", "PAST_DUE"] } },
    });
    if (isAccepted === 0) return { cancelSubscription: providerSubscriptionId };
  }
  const isUsedUp = link && (await tx.paymentLink.count({ where: { id: link.id, status: "PAID" } })) > 0;
  return isUsedUp ? { closeCheckouts: { paymentLinkId: link.id } } : {};
}

/** Marks the payment that opened the checkout as paid. */
async function savePaid(tx: DbOrTx, notice: Notice<"paid">, first: FirstPayment, reviewReason: ReviewReason | null) {
  await tx.payment.update({
    where: { id: first.id },
    data: {
      status: "SUCCEEDED",
      providerPaymentId: notice.providerPaymentId,
      amount: notice.amount || first.amount,
      currency: notice.currency,
      paidAt: notice.paidAt,
      failureCode: null,
      reviewReason,
    },
  });
}

const firstPaymentInclude = {
  subscription: { include: { plan: { select: { interval: true } }, student: { select: { timeZone: true } } } },
  paymentLink: true,
} satisfies Prisma.PaymentInclude;
type FirstPayment = Prisma.PaymentGetPayload<{ include: typeof firstPaymentInclude }>;

/** Why this payment cannot give a place in the group, or null when it can. */
async function findEnrolmentProblem(
  tx: DbOrTx,
  { notice, first, group, student }: {
    notice: Notice<"paid">;
    first: FirstPayment;
    group: { id: string; capacity: number | null; archivedAt: Date | null };
    student: { id: string; status: string };
  },
): Promise<ReviewReason | null> {
  const link = first.paymentLink;
  if (link?.status === "PAID") return "DUPLICATE_PAYMENT";
  // A link that only reached its expiry date is accepted: the checkout was opened in time.
  if (link?.status === "REVOKED" || group.archivedAt || student.status === "ANONYMISED") return "LINK_INACTIVE";
  if (notice.amount !== first.amount || notice.currency !== first.currency) return "AMOUNT_MISMATCH";

  const live = await tx.subscription.count({
    where: { studentId: student.id, groupId: group.id, status: { in: ["ACTIVE", "PAST_DUE"] } },
  });
  if (live > 0) return "ALREADY_ENROLLED";
  if (group.capacity === null) return null;
  const members = await tx.groupMembership.findMany({
    where: { groupId: group.id, leftAt: null },
    select: { studentId: true },
  });
  const isMember = members.some(({ studentId }) => studentId === student.id);
  return !isMember && members.length >= group.capacity ? "GROUP_FULL" : null;
}

/** The subscription, the student, the group and the link change together or not at all. */
async function enrol(tx: DbOrTx, notice: Notice<"paid">, { subscription, paymentLink: link, ...payment }: FirstPayment) {
  const { id: subscriptionId, studentId, groupId, plan } = subscription;
  const student = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
  // A new student may have corrected the details after the record was created.
  const corrected =
    student.status === "PENDING" && link?.studentId === studentId && isCountryCode(link.confirmedCountry)
      ? {
          name: link.confirmedName ?? student.name,
          email: link.confirmedEmail ?? student.email,
          country: link.confirmedCountry,
          locale: MARKETS[link.confirmedCountry].locale,
          timeZone: MARKETS[link.confirmedCountry].timeZone,
        }
      : {};
  await tx.student.update({
    where: { id: studentId },
    data: { ...corrected, status: "ACTIVE", ...(notice.customerId && { stripeCustomerId: notice.customerId }) },
  });

  // The provider knows the period only when it renews by itself.
  const { renewal } = notice;
  const { start, end, anchorDay } = renewal
    ? { ...renewal, anchorDay: null }
    : firstPeriod(notice.paidAt, plan.interval, corrected.timeZone ?? student.timeZone);
  await tx.subscription.update({
    where: { id: subscriptionId },
    data: {
      status: "ACTIVE",
      amount: notice.amount,
      currency: notice.currency,
      // The student may have opened checkouts for other methods too. This is the one that was paid.
      renewalMode: renewal ? "AUTOMATIC" : "MANUAL",
      providerSubscriptionId: renewal?.providerSubscriptionId ?? null,
      billingAnchorDay: anchorDay,
      currentPeriodStart: start,
      currentPeriodEnd: end,
      canceledAt: null,
    },
  });
  const isMember = await tx.groupMembership.count({ where: { studentId, groupId, leftAt: null } });
  if (isMember === 0) await tx.groupMembership.create({ data: { studentId, groupId } });

  if (link) {
    await tx.paymentLink.update({
      where: { id: link.id },
      data: {
        status: "PAID",
        usedAt: notice.paidAt,
        reviewReason: null,
        // Someone else may have typed their details on the same link in the meantime.
        ...(link.studentId !== studentId && {
          studentId,
          confirmedName: student.name,
          confirmedEmail: student.email,
          confirmedCountry: student.country,
        }),
      },
    });
  }
  await recordAudit(tx, {
    actorId: null,
    action: "subscription.activated",
    entity: "Subscription",
    entityId: subscriptionId,
    metadata: { paymentId: payment.id, groupId, ...(link && { linkId: link.id }) },
  });
  logger.info("Subscription activated", { subscriptionId, studentId, groupId, paymentId: payment.id });
}

/** One more period, paid through a renewal link. */
async function applyManualRenewal(tx: DbOrTx, notice: Notice<"paid">, first: FirstPayment, link: { id: string; status: string }) {
  const { subscription } = first;
  const { id: subscriptionId, currentPeriodEnd } = subscription;
  const isLive = subscription.status === "ACTIVE" || subscription.status === "PAST_DUE";
  const reason = ((): ReviewReason | null => {
    if (link.status === "PAID") return "DUPLICATE_PAYMENT";
    if (!isLive || !currentPeriodEnd) return "SUBSCRIPTION_ENDED";
    return notice.amount !== first.amount || notice.currency !== first.currency ? "AMOUNT_MISMATCH" : null;
  })();
  await savePaid(tx, notice, first, reason);
  if (reason) await reportProblem(tx, first.id, reason);
  // A different amount is only a question for the manager: the student keeps the place.
  if (!currentPeriodEnd || (reason && reason !== "AMOUNT_MISMATCH")) return;

  const { billingAnchorDay, plan, student } = subscription;
  const current = { currentEnd: currentPeriodEnd, anchorDay: billingAnchorDay, interval: plan.interval, timeZone: student.timeZone };
  const { start, end, anchorDay } = renewalPeriod(current, notice.paidAt, getBillingPolicy().graceDays);
  await tx.subscription.update({
    where: { id: subscriptionId },
    data: {
      status: "ACTIVE",
      currentPeriodStart: start,
      currentPeriodEnd: end,
      billingAnchorDay: anchorDay,
      // Someone who cancelled and then pays wants to stay.
      cancelAtPeriodEnd: false,
    },
  });
  await tx.paymentLink.update({ where: { id: link.id }, data: { status: "PAID", usedAt: notice.paidAt } });
  await recordAudit(tx, {
    actorId: null,
    action: "subscription.renewed",
    entity: "Subscription",
    entityId: subscriptionId,
    metadata: { paymentId: first.id, linkId: link.id },
  });
  logger.info("Subscription renewed", { subscriptionId, paymentId: first.id });
}

/** A period the provider charged by itself, or an extra charge that belongs to nothing. */
async function applyRenewal(
  tx: DbOrTx,
  notice: Notice<"paid">,
  { first: { subscription, provider, method }, saved }: { first: FirstPayment; saved: { id: string } | null },
): Promise<void> {
  const { renewal } = notice;
  const isLive = subscription.status === "ACTIVE" || subscription.status === "PAST_DUE";
  const paidBeforeTheEnd = subscription.canceledAt !== null && notice.paidAt <= subscription.canceledAt;
  const reason = ((): ReviewReason | null => {
    // A single payment pays for one thing only, so a second one for the same checkout is extra.
    if (!renewal || subscription.providerSubscriptionId !== renewal.providerSubscriptionId) return "DUPLICATE_PAYMENT";
    if (!isLive && !paidBeforeTheEnd) return "SUBSCRIPTION_ENDED";
    if (notice.amount !== subscription.amount || notice.currency !== subscription.currency) return "AMOUNT_MISMATCH";
    return null;
  })();

  // Nothing is charged when a discount or a credit covers everything, so there is no payment to save.
  if (notice.amount > 0) {
    const data = {
      status: "SUCCEEDED" as const,
      amount: notice.amount,
      currency: notice.currency,
      paidAt: notice.paidAt,
      failureCode: null,
      reviewReason: reason,
    };
    const payment = saved
      ? await tx.payment.update({ where: { id: saved.id }, data })
      : await tx.payment.create({
          data: {
            ...data,
            subscriptionId: subscription.id,
            provider,
            method,
            providerPaymentId: notice.providerPaymentId,
          },
        });
    if (reason) await reportProblem(tx, payment.id, reason);
  }
  // A different amount is only a question for the manager: the student keeps the place.
  if (!renewal || !isLive || (reason && reason !== "AMOUNT_MISMATCH")) return;
  // A late message about an older period must not shorten the current one.
  if (subscription.currentPeriodEnd && renewal.end <= subscription.currentPeriodEnd) return;

  await tx.subscription.update({
    where: { id: subscription.id },
    data: { status: "ACTIVE", currentPeriodStart: renewal.start, currentPeriodEnd: renewal.end },
  });
  await recordAudit(tx, {
    actorId: null,
    action: "subscription.renewed",
    entity: "Subscription",
    entityId: subscription.id,
    metadata: { providerPaymentId: notice.providerPaymentId },
  });
  logger.info("Subscription renewed", { subscriptionId: subscription.id });
}

async function reportProblem(tx: DbOrTx, paymentId: string, reason: ReviewReason): Promise<void> {
  await recordAudit(tx, {
    actorId: null,
    action: "payment.flagged",
    entity: "Payment",
    entityId: paymentId,
    metadata: { reason },
  });
  logger.warn("Payment needs review", { paymentId, reason });
}

/** Saves a refused renewal in the payment history. The first payment is retried inside the checkout. */
async function applyFailed(tx: DbOrTx, provider: PaymentProviderId, notice: Notice<"failed">): Promise<FollowUp> {
  if (notice.isFirst) return {};
  const { providerPaymentId, providerSubscriptionId, amount, currency } = notice;
  const found = await tx.subscription.findUnique({ where: { providerSubscriptionId }, select: { id: true, studentId: true } });
  if (!found || amount === 0) return {};
  await lockStudents(tx, [found.studentId]);
  // The same charge can be refused several times, and the refusal can arrive after it was paid.
  const saved = await tx.payment.findUnique({
    where: { provider_providerPaymentId: { provider, providerPaymentId } },
    select: { id: true },
  });
  if (saved) return {};
  const { method } = await tx.payment.findUniqueOrThrow({ where: { id: notice.paymentId }, select: { method: true } });
  await tx.payment.create({
    data: { subscriptionId: found.id, provider, method, providerPaymentId, amount, currency, status: "FAILED" },
  });
  logger.warn("Renewal payment failed", { subscriptionId: found.id });
  return {};
}

async function applySubscriptionChange(tx: DbOrTx, notice: Notice<"subscriptionChanged">): Promise<FollowUp> {
  const { providerSubscriptionId, state, cancelAtPeriodEnd } = notice;
  const found = await tx.subscription.findUnique({ where: { providerSubscriptionId }, select: { id: true, studentId: true } });
  // Not active yet, or never accepted: there is nothing to update.
  if (!found) return {};
  await lockStudents(tx, [found.studentId]);
  const subscription = await tx.subscription.findUniqueOrThrow({ where: { id: found.id } });
  if (subscription.status !== "ACTIVE" && subscription.status !== "PAST_DUE") return {};

  if (state === "canceled" || state === "unpaid") {
    await endSubscription(tx, subscription, state === "unpaid" ? "EXPIRED" : "CANCELED", notice.endedAt ?? new Date());
    return {};
  }
  const status = state === "overdue" ? "PAST_DUE" : "ACTIVE";
  if (status === subscription.status && cancelAtPeriodEnd === subscription.cancelAtPeriodEnd) return {};
  await tx.subscription.update({ where: { id: subscription.id }, data: { status, cancelAtPeriodEnd } });
  logger.info("Subscription changed", { subscriptionId: subscription.id, status, cancelAtPeriodEnd });
  return {};
}

/** Ends a subscription, and the student's place in the group with it. Lock the student first. */
export async function endSubscription(
  tx: DbOrTx,
  { id, studentId, groupId }: { id: string; studentId: string; groupId: string },
  status: Extract<SubscriptionStatus, "CANCELED" | "EXPIRED">,
  endedAt: Date,
): Promise<void> {
  await tx.subscription.update({ where: { id }, data: { status, canceledAt: endedAt } });
  await tx.paymentLink.updateMany({
    where: { subscriptionId: id, type: "RENEWAL", status: { in: ["PENDING", "OPENED"] } },
    data: { status: "EXPIRED" },
  });
  const others = await tx.subscription.findMany({
    where: { studentId, status: { in: ["ACTIVE", "PAST_DUE"] } },
    select: { groupId: true },
  });
  if (!others.some((other) => other.groupId === groupId)) {
    await tx.groupMembership.updateMany({ where: { studentId, groupId, leftAt: null }, data: { leftAt: endedAt } });
  }
  if (others.length === 0) {
    await tx.student.updateMany({ where: { id: studentId, status: "ACTIVE" }, data: { status: "INACTIVE" } });
  }
  await recordAudit(tx, { actorId: null, action: "subscription.ended", entity: "Subscription", entityId: id, metadata: { status } });
  logger.info("Subscription ended", { subscriptionId: id, status });
}

const toReview = { reviewReason: { not: null }, reviewedAt: null } satisfies Prisma.PaymentWhereInput;

/** Money that arrived but needs a decision from the manager, oldest first. */
export async function listPaymentsToReview(db: DbOrTx) {
  const payments = await db.payment.findMany({
    where: toReview,
    select: {
      id: true,
      amount: true,
      currency: true,
      method: true,
      status: true,
      paidAt: true,
      reviewReason: true,
      subscription: {
        select: { student: { select: { id: true, name: true, status: true } }, group: { select: { name: true } } },
      },
    },
    orderBy: [{ paidAt: "asc" }, { id: "asc" }],
  });
  return payments.flatMap(({ subscription, reviewReason, ...payment }) =>
    reviewReason ? [{ ...payment, reviewReason, student: subscription.student, groupName: subscription.group.name }] : [],
  );
}

/** The manager has dealt with a flagged payment. It leaves the list but stays in the history. */
export async function resolvePayment(db: Db, actorId: string, id: string): Promise<"ok" | "notFound"> {
  return db.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({ where: { id, ...toReview }, data: { reviewedAt: new Date() } });
    if (count === 0) return "notFound";
    const { paymentLinkId } = await tx.payment.findUniqueOrThrow({ where: { id }, select: { paymentLinkId: true } });
    if (paymentLinkId && (await tx.payment.count({ where: { paymentLinkId, ...toReview } })) === 0) {
      await tx.paymentLink.update({ where: { id: paymentLinkId }, data: { reviewReason: null } });
    }
    await recordAudit(tx, { actorId, action: "payment.reviewed", entity: "Payment", entityId: id });
    return "ok";
  });
}
