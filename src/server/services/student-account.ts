import type { Subscription } from "@/generated/prisma/client";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockStudents } from "@/server/db/locks";
import { logger } from "@/server/logging/logger";
import { findProvider, type Providers } from "@/server/payments/registry";
import { recordAudit } from "./audit";
import { daysAfter, RENEWAL_OPENS_DAYS } from "./billing-policy";
import { closeCheckouts } from "./checkout";
import { endSubscription } from "./payments";

const LIVE = ["ACTIVE", "PAST_DUE"] as const;

/** Everything on the student's own page. Every query is limited to this student. */
export async function getAccount(db: DbOrTx, studentId: string, now = new Date()) {
  const rows = await db.subscription.findMany({
    where: { studentId, status: { not: "PENDING" }, currentPeriodEnd: { not: null } },
    include: {
      plan: { select: { name: true, interval: true } },
      group: {
        select: {
          name: true,
          whatsappInviteUrl: true,
          memberships: { where: { studentId, leftAt: null }, select: { id: true }, take: 1 },
        },
      },
      payments: {
        // An open or abandoned checkout is not a payment yet.
        where: { status: { in: ["PROCESSING", "SUCCEEDED", "FAILED", "REFUNDED"] } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });

  const subscriptions = rows.flatMap(({ plan, group, payments, status, currentPeriodEnd: end, ...row }) => {
    if (!end) return [];
    const isLive = status === "ACTIVE" || status === "PAST_DUE";
    const isConfirming = payments.some((payment) => payment.status === "PROCESSING");
    const isManual = row.renewalMode === "MANUAL";
    return [
      {
        id: row.id,
        status,
        amount: row.amount,
        currency: row.currency,
        renewalMode: row.renewalMode,
        endsAtPeriodEnd: row.cancelAtPeriodEnd,
        endsAt: isLive ? end : (row.canceledAt ?? end),
        planName: plan.name,
        interval: plan.interval,
        groupName: group.name,
        whatsappInviteUrl: isLive && group.memberships.length > 0 ? group.whatsappInviteUrl : null,
        isLive,
        /** A payment was made and the provider has not confirmed it yet. */
        isConfirming: isLive && isConfirming,
        canRenew: isLive && isManual && !isConfirming && end <= daysAfter(now, RENEWAL_OPENS_DAYS),
        /** A card that was refused: the charge can be paid on the provider's page. */
        canPayOverdue: status === "PAST_DUE" && !isManual,
        canCancel: isLive && !row.cancelAtPeriodEnd,
      },
    ];
  });
  const payments = rows
    .flatMap((row) => row.payments.map((payment) => ({ ...payment, planName: row.plan.name })))
    .map(({ id, status, amount, currency, method, paidAt, createdAt, planName }) => ({
      id,
      status,
      amount,
      currency,
      method,
      planName,
      date: paidAt ?? createdAt,
    }))
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  return { subscriptions, payments };
}

/** The provider that charges a subscription, known from what was already paid. */
export async function findRenewingProvider(db: DbOrTx, providers: Providers, subscriptionId: string) {
  const payment = await db.payment.findFirst({
    where: { subscriptionId, paidAt: { not: null } },
    select: { provider: true, subscription: { select: { providerSubscriptionId: true } } },
  });
  const provider = payment && findProvider(providers, payment.provider);
  const reference = payment?.subscription.providerSubscriptionId;
  return provider && reference ? { provider, reference } : null;
}

export type CancelResult = "ok" | "notFound" | "automaticRenewal";

/**
 * The student stays until the end of what is paid. When that date has passed, the subscription ends
 * now. Automatic charges stop at the provider first: if that fails, nothing changes here.
 */
export async function cancelSubscription(
  db: Db,
  providers: Providers,
  studentId: string,
  subscriptionId: string,
): Promise<CancelResult> {
  const live = { id: subscriptionId, studentId, status: { in: [...LIVE] } };
  const found = await db.subscription.findFirst({ where: live });
  if (!found) return "notFound";
  const isOver = ({ status, renewalMode, currentPeriodEnd }: Subscription) =>
    status === "PAST_DUE" || (renewalMode === "MANUAL" && currentPeriodEnd !== null && currentPeriodEnd <= new Date());

  if (found.renewalMode === "AUTOMATIC") {
    const renewing = await findRenewingProvider(db, providers, subscriptionId);
    if (!renewing) return "automaticRenewal";
    const { provider, reference } = renewing;
    try {
      await (isOver(found) ? provider.cancelSubscription(reference) : provider.stopRenewing(reference));
    } catch (error) {
      logger.error("Could not cancel a renewal", { subscriptionId, error });
      return "automaticRenewal";
    }
  }

  await db.$transaction(async (tx) => {
    await lockStudents(tx, [studentId]);
    // The provider's own message about this can arrive first.
    const subscription = await tx.subscription.findFirst({ where: live });
    if (!subscription) return;
    if (isOver(subscription)) {
      await endSubscription(tx, subscription, "CANCELED", new Date());
    } else {
      await tx.subscription.update({ where: { id: subscriptionId }, data: { cancelAtPeriodEnd: true } });
    }
    await recordAudit(tx, {
      actorId: null,
      action: "subscription.canceledByStudent",
      entity: "Subscription",
      entityId: subscriptionId,
    });
  });
  logger.info("Subscription canceled by the student", { subscriptionId });
  // A renewal opened before this must not be paid by mistake.
  await closeCheckouts(db, providers, { subscriptionId });
  return "ok";
}

/** The provider's page for a charge that was refused. Null when there is nothing to pay. */
export async function getOverduePage(db: DbOrTx, providers: Providers, studentId: string, subscriptionId: string) {
  const overdue = { id: subscriptionId, studentId, status: "PAST_DUE", renewalMode: "AUTOMATIC" } as const;
  if ((await db.subscription.count({ where: overdue })) === 0) return null;
  const renewing = await findRenewingProvider(db, providers, subscriptionId);
  return renewing ? renewing.provider.getOverduePage(renewing.reference) : null;
}
