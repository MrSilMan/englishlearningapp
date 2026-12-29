import type { Prisma } from "@/generated/prisma/client";
import type { Db } from "@/server/db/client";
import { lockStudents } from "@/server/db/locks";
import { logger } from "@/server/logging/logger";
import type { Providers } from "@/server/payments/registry";
import { recordAudit } from "./audit";
import { daysAfter, getBillingPolicy } from "./billing-policy";
import { closeCheckouts } from "./checkout";
import { endSubscription } from "./payments";
import { deleteExpiredAccess } from "./student-access";
import { findRenewingProvider } from "./student-account";
import { reconcilePayment } from "./webhooks";

/*
 * Work the scheduler repeats. Everything here can run twice, or at the same time as a payment:
 * each change checks the current state again after taking its lock.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const AT_ONCE = 5;

/** Handles every item even if some fail, and then reports the failures as one error. */
async function forEach(name: string, ids: string[], work: (id: string) => Promise<void>): Promise<void> {
  const waiting = [...ids];
  let failed = 0;
  const next = async (): Promise<void> => {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      try {
        await work(id);
      } catch (error) {
        failed++;
        logger.error("Job item failed", { job: name, id, error });
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  if (failed > 0) throw new Error(`${name}: ${failed} of ${ids.length} failed`);
}

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id);

/** A bank can take days to confirm a payment. Until it answers, the student is not late. */
const notConfirming = { payments: { none: { status: "PROCESSING" } } } satisfies Prisma.SubscriptionWhereInput;

/** Moves subscriptions that ran out to their next state: overdue, ended by the student, or expired. */
export async function updateDueSubscriptions(db: Db, providers: Providers, now = new Date()): Promise<void> {
  const { graceDays, expiryDays } = getBillingPolicy();
  const ended = {
    ...notConfirming,
    renewalMode: "MANUAL",
    status: { in: ["ACTIVE", "PAST_DUE"] },
    cancelAtPeriodEnd: true,
    currentPeriodEnd: { lte: now },
  } satisfies Prisma.SubscriptionWhereInput;
  const overdue = {
    ...notConfirming,
    renewalMode: "MANUAL",
    status: "ACTIVE",
    cancelAtPeriodEnd: false,
    currentPeriodEnd: { lte: daysAfter(now, -graceDays) },
  } satisfies Prisma.SubscriptionWhereInput;
  const expired = {
    ...notConfirming,
    status: "PAST_DUE",
    currentPeriodEnd: { lte: daysAfter(now, -expiryDays) },
  } satisfies Prisma.SubscriptionWhereInput;

  /** Runs `change` only if the subscription still matches once nothing else can change it. */
  const change = async (
    id: string,
    where: Prisma.SubscriptionWhereInput,
    apply: (tx: Prisma.TransactionClient, subscription: Prisma.SubscriptionGetPayload<object>) => Promise<void>,
  ) => {
    const { studentId } = await db.subscription.findUniqueOrThrow({ where: { id }, select: { studentId: true } });
    await db.$transaction(async (tx) => {
      await lockStudents(tx, [studentId]);
      const subscription = await tx.subscription.findFirst({ where: { ...where, id } });
      if (subscription) await apply(tx, subscription);
    });
  };
  const find = async (where: Prisma.SubscriptionWhereInput) =>
    idsOf(await db.subscription.findMany({ where, select: { id: true } }));

  const steps = [
    async () =>
      forEach("canceled-subscriptions", await find(ended), async (id) => {
        await change(id, ended, (tx, subscription) =>
          endSubscription(tx, subscription, "CANCELED", subscription.currentPeriodEnd ?? now),
        );
        await closeCheckouts(db, providers, { subscriptionId: id });
      }),
    async () =>
      forEach("overdue-subscriptions", await find(overdue), (id) =>
        change(id, overdue, async (tx) => {
          await tx.subscription.update({ where: { id }, data: { status: "PAST_DUE" } });
          await recordAudit(tx, { actorId: null, action: "subscription.overdue", entity: "Subscription", entityId: id });
          logger.info("Subscription overdue", { subscriptionId: id });
        }),
      ),
    async () =>
      forEach("expired-subscriptions", await find(expired), async (id) => {
        const { renewalMode } = await db.subscription.findUniqueOrThrow({ where: { id }, select: { renewalMode: true } });
        if (renewalMode === "AUTOMATIC") {
          // Stop the charges first, or a card could be charged for a place the student has lost.
          const renewing = await findRenewingProvider(db, providers, id);
          if (!renewing) throw new Error("No provider to cancel this subscription");
          await renewing.provider.cancelSubscription(renewing.reference);
        }
        await change(id, expired, (tx, subscription) => endSubscription(tx, subscription, "EXPIRED", now));
        await closeCheckouts(db, providers, { subscriptionId: id });
      }),
  ];
  await runAll(steps);
}

/** Runs every step, and only then fails if one of them did. */
async function runAll(steps: (() => Promise<unknown>)[]): Promise<void> {
  const errors: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, errors.map(String).join("; "));
}

/** Marks what ran out, so lists and reports are right even if nobody opens the link again. */
export async function expireLinksAndPayments(db: Db, now = new Date()): Promise<void> {
  const links = await db.paymentLink.updateMany({
    where: { status: { in: ["PENDING", "OPENED"] }, expiresAt: { lte: now } },
    data: { status: "EXPIRED" },
  });
  const anHourAgo = new Date(now.getTime() - 60 * MINUTE);
  // The provider never answered when these were opened. The others are settled by `reconcilePayments`.
  const payments = await db.payment.updateMany({
    where: { status: "PENDING", checkoutSessionId: null, createdAt: { lte: anHourAgo } },
    data: { status: "EXPIRED" },
  });
  // Someone started to enrol and did not pay. A payment that still arrives is handled as usual.
  const subscriptions = await db.subscription.updateMany({
    where: {
      status: "PENDING",
      createdAt: { lte: anHourAgo },
      payments: {
        none: {
          OR: [
            { status: { in: ["PENDING", "PROCESSING", "SUCCEEDED"] } },
            { paymentLink: { status: { in: ["PENDING", "OPENED"] } } },
          ],
        },
      },
    },
    data: { status: "EXPIRED" },
  });
  await deleteExpiredAccess(db, now);
  const counts = { links: links.count, payments: payments.count, subscriptions: subscriptions.count };
  if (counts.links + counts.payments + counts.subscriptions > 0) logger.info("Expired", counts);
}

/** The provider's own message usually arrives within seconds, so newer payments are left alone. */
const RECENT_FROM_MS = 10 * MINUTE;

/**
 * Asks the providers about payments that never got an answer. "recent" runs often. "old" is for what
 * takes days, such as a bank that is slow to confirm, and runs less.
 */
export async function reconcilePayments(db: Db, providers: Providers, age: "recent" | "old", now = new Date()): Promise<void> {
  const before = (ms: number) => new Date(now.getTime() - ms);
  const createdAt = age === "recent" ? { lte: before(RECENT_FROM_MS), gt: before(DAY) } : { lte: before(DAY) };
  const payments = await db.payment.findMany({
    where: { status: { in: ["PENDING", "PROCESSING"] }, checkoutSessionId: { not: null }, createdAt },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  await forEach("payment-reconciliation", idsOf(payments), async (id) => {
    await reconcilePayment(db, providers, id);
  });
}
