import type { Prisma } from "@/generated/prisma/client";
import { linkState } from "@/lib/link-state";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockLink } from "@/server/db/locks";
import { createToken } from "@/server/links/token";
import { logger } from "@/server/logging/logger";
import { recordAudit } from "./audit";
import { daysAfter, getBillingPolicy, RENEWAL_OPENS_DAYS } from "./billing-policy";
import { renewalPeriod } from "./periods";

const LIVE = ["ACTIVE", "PAST_DUE"] as const;
const isLive = ({ status }: { status: string }) => status === "ACTIVE" || status === "PAST_DUE";

/** Subscriptions paid each period whose next payment can be made now. */
const renewableNow = (now: Date) =>
  ({
    renewalMode: "MANUAL",
    status: { in: [...LIVE] },
    currentPeriodEnd: { lte: daysAfter(now, RENEWAL_OPENS_DAYS) },
  }) satisfies Prisma.SubscriptionWhereInput;

/**
 * Prepares one link for each period that is about to end. The address does not exist yet: it is
 * created when the manager sends it. The database allows one link per period, so this can be repeated.
 */
async function prepareLinks(db: DbOrTx, where: Prisma.SubscriptionWhereInput): Promise<number> {
  const subscriptions = await db.subscription.findMany({
    where: { ...where, links: { none: { type: "RENEWAL", status: { in: ["PENDING", "OPENED"] } } } },
    select: { id: true, studentId: true, groupId: true, planId: true, currentPeriodEnd: true },
  });
  const { expiryDays } = getBillingPolicy();
  const { count } = await db.paymentLink.createMany({
    data: subscriptions.flatMap(({ id, currentPeriodEnd, ...ids }) =>
      currentPeriodEnd
        ? [
            {
              type: "RENEWAL" as const,
              ...ids,
              subscriptionId: id,
              renewalForEnd: currentPeriodEnd,
              // Works for as long as the student keeps the place.
              expiresAt: daysAfter(currentPeriodEnd, expiryDays),
            },
          ]
        : [],
    ),
    skipDuplicates: true,
  });
  return count;
}

export async function createRenewalLinks(db: Db, now = new Date()): Promise<void> {
  const created = await prepareLinks(db, { ...renewableNow(now), cancelAtPeriodEnd: false });
  if (created > 0) logger.info("Renewal links created", { count: created });
}

/** The link a student pays from their own page. Null when it is too early or there is nothing to renew. */
export async function findRenewalLink(db: DbOrTx, studentId: string, subscriptionId: string, now = new Date()) {
  const where = { ...renewableNow(now), id: subscriptionId, studentId };
  await prepareLinks(db, where);
  return db.paymentLink.findFirst({
    where: { subscriptionId, type: "RENEWAL", status: { in: ["PENDING", "OPENED"] }, subscription: where },
    select: { id: true },
  });
}

/** Renewals the manager still has to send or follow up, the most urgent first. */
export async function listRenewals(db: DbOrTx) {
  const links = await db.paymentLink.findMany({
    where: {
      type: "RENEWAL",
      status: { in: ["PENDING", "OPENED"] },
      subscription: { status: { in: [...LIVE] }, cancelAtPeriodEnd: false },
    },
    select: {
      id: true,
      status: true,
      tokenHash: true,
      renewalForEnd: true,
      student: { select: { id: true, name: true } },
      group: { select: { name: true } },
      subscription: {
        select: {
          status: true,
          amount: true,
          currency: true,
          payments: { where: { status: "PROCESSING" }, select: { id: true }, take: 1 },
        },
      },
    },
    orderBy: [{ renewalForEnd: "asc" }, { id: "asc" }],
  });
  return links.flatMap(({ id, status, tokenHash, renewalForEnd: dueAt, student, group, subscription }) => {
    if (!dueAt || !student || !subscription) return [];
    const { amount, currency, payments } = subscription;
    const state =
      payments.length > 0 ? "processing"
      : status === "OPENED" ? "opened"
      : tokenHash ? "created"
      : "toSend";
    const isOverdue = subscription.status === "PAST_DUE";
    return [{ id, state, isOverdue, dueAt, student, groupName: group.name, amount, currency } as const];
  });
}

export type RenewalToSend = {
  token: string;
  name: string;
  phone: string | null;
  country: string;
  timeZone: string;
  groupName: string;
  amount: number;
  currency: string;
  dueAt: Date;
};

/** Creates the address of a renewal link. An address created earlier stops working. */
export async function createRenewalAddress(
  db: Db,
  actorId: string,
  id: string,
): Promise<{ ok: true; renewal: RenewalToSend } | { ok: false; error: "notFound" | "linkClosed" }> {
  return db.$transaction(async (tx) => {
    await lockLink(tx, id);
    const link = await tx.paymentLink.findFirst({
      where: { id, type: "RENEWAL" },
      include: { student: true, group: true, subscription: true },
    });
    if (!link?.student || !link.subscription || !link.renewalForEnd) return { ok: false, error: "notFound" };
    const { student, group, subscription, renewalForEnd: dueAt } = link;
    if (renewalState({ ...link, subscription }) !== "open") return { ok: false, error: "linkClosed" };

    const { token, tokenHash } = createToken();
    await tx.paymentLink.update({ where: { id }, data: { tokenHash, status: "PENDING", openedAt: null } });
    await recordAudit(tx, { actorId, action: "renewal.sent", entity: "PaymentLink", entityId: id });
    logger.info("Renewal address created", { linkId: id });
    const { name, phone, country, timeZone } = student;
    const { amount, currency } = subscription;
    return { ok: true, renewal: { token, name, phone, country, timeZone, groupName: group.name, amount, currency, dueAt } };
  });
}

export type RenewalState = "open" | "paid" | "closed";

export function renewalState(
  link: Parameters<typeof linkState>[0] & { subscription: { status: string } | null },
  now?: Date,
): RenewalState {
  const state = linkState(link, now);
  if (state === "PAID") return "paid";
  const isOpen = state === "PENDING" || state === "OPENED";
  return isOpen && link.subscription && isLive(link.subscription) ? "open" : "closed";
}

const offerInclude = { plan: true, group: { select: { name: true } }, student: true } satisfies Prisma.SubscriptionInclude;
type OfferedSubscription = Prisma.SubscriptionGetPayload<{ include: typeof offerInclude }>;

/** What a renewal costs and the time it adds if it is paid now. Nothing here says who the student is. */
function describeOffer({ plan, group, student, ...subscription }: OfferedSubscription, dueAt: Date, now = new Date()) {
  const { amount, currency, billingAnchorDay: anchorDay } = subscription;
  const { interval, name: planName } = plan;
  const { timeZone, country } = student;
  const { graceDays } = getBillingPolicy();
  const { end } = renewalPeriod({ currentEnd: dueAt, anchorDay, interval, timeZone }, now, graceDays);
  return { amount, currency, interval, planName, groupName: group.name, country, timeZone, dueAt, paidUntil: end };
}
export type RenewalOffer = ReturnType<typeof describeOffer>;

/** Everything the renewal page may show to whoever has the link. */
export async function getRenewalPage(db: DbOrTx, tokenHash: string) {
  const link = await db.paymentLink.findFirst({
    where: { tokenHash, type: "RENEWAL" },
    include: { subscription: { include: offerInclude } },
  });
  if (!link?.subscription || !link.renewalForEnd) return null;
  return {
    state: renewalState(link),
    offer: describeOffer(link.subscription, link.renewalForEnd),
    // For the server only: the page must not show them.
    linkId: link.id,
    student: link.subscription.student,
  };
}

/** The same for a student who is signed in. */
export async function getRenewalOffer(db: DbOrTx, studentId: string, subscriptionId: string, now = new Date()) {
  const subscription = await db.subscription.findFirst({
    where: { ...renewableNow(now), id: subscriptionId, studentId },
    include: offerInclude,
  });
  return subscription?.currentPeriodEnd ? describeOffer(subscription, subscription.currentPeriodEnd, now) : null;
}
