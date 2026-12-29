import { COUNTRY_CODES, countryFromPhone, isCountryCode, MARKETS, type CountryCode } from "@/config/markets";
import { Prisma, type LinkStatus, type ReviewReason } from "@/generated/prisma/client";
import { linkState } from "@/lib/link-state";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockLink, lockStudents } from "@/server/db/locks";
import { logger } from "@/server/logging/logger";
import { recordAudit } from "./audit";
import { parseSchedule } from "./groups";
import { priceForLink } from "./pricing";
import type { StudentInput } from "./students";

/** What a visitor sees when opening a link. Only "open" leads to the form. */
export type JoinState = "open" | "paid" | "expired" | "revoked" | "unavailable" | "full";

type CheckedLink = {
  status: LinkStatus;
  expiresAt: Date;
  group: { archivedAt: Date | null; capacity: number | null; _count: { memberships: number } };
  plan: { active: boolean };
};

export function joinState(link: CheckedLink, now = new Date()): JoinState {
  switch (linkState(link, now)) {
    case "PAID":
      return "paid";
    case "REVOKED":
      return "revoked";
    case "EXPIRED":
      return "expired";
  }
  if (link.group.archivedAt || !link.plan.active) return "unavailable";
  const { capacity, _count } = link.group;
  return capacity !== null && _count.memberships >= capacity ? "full" : "open";
}

export const joinInclude = {
  group: { include: { _count: { select: { memberships: { where: { leftAt: null } } } } } },
  plan: { include: { prices: true } },
} satisfies Prisma.PaymentLinkInclude;

/**
 * Everything the join page may show. The WhatsApp invite is left out on purpose: it is only for
 * students who have paid. So is anything about an existing student.
 */
export async function getJoinPage(db: DbOrTx, tokenHash: string, checkoutReference?: string) {
  const link = await db.paymentLink.findFirst({ where: { tokenHash, type: "ENROLMENT" }, include: joinInclude });
  if (!link) return null;
  const { group, plan, prefillName, prefillPhone, prefillCountry } = link;
  const country = isCountryCode(prefillCountry) ? prefillCountry : countryFromPhone(prefillPhone ?? "");
  const state = joinState(link);
  if (state !== "open") return { state, country };

  const typed = checkoutReference ? await getTypedDetails(db, link, checkoutReference) : null;
  return {
    state,
    country: typed?.country ?? country,
    name: typed?.name ?? prefillName,
    phone: typed?.phone ?? prefillPhone,
    email: typed?.email ?? null,
    method: typed?.method ?? null,
    expiresAt: link.expiresAt,
    group: {
      name: group.name,
      description: group.description,
      level: group.level,
      teacherName: group.teacherName,
      timeZone: group.timeZone,
      schedule: parseSchedule(group.schedule),
    },
    plan: { name: plan.name, interval: plan.interval },
    prices: Object.fromEntries(
      COUNTRY_CODES.map((code) => [code, priceForLink(link, plan.prices, code)]),
    ) as Record<CountryCode, ReturnType<typeof priceForLink>>,
  };
}

/**
 * What this visitor typed before going to the checkout, so coming back does not mean starting over.
 * Only the browser that opened the checkout knows its reference. Everyone else gets an empty form.
 */
async function getTypedDetails(
  db: DbOrTx,
  link: { id: string; studentId: string | null; confirmedName: string | null; confirmedEmail: string | null; confirmedCountry: string | null },
  checkoutSessionId: string,
) {
  const payment = await db.payment.findFirst({
    where: { checkoutSessionId, paymentLinkId: link.id },
    select: { method: true, subscription: { select: { student: { select: { id: true, phone: true } } } } },
  });
  if (!payment) return null;
  const { student } = payment.subscription;
  // Someone else has used the link since then, so these details are not theirs.
  if (student.id !== link.studentId || !isCountryCode(link.confirmedCountry)) return null;
  return {
    name: link.confirmedName,
    phone: student.phone,
    email: link.confirmedEmail,
    country: link.confirmedCountry,
    method: payment.method,
  };
}

export async function markLinkOpened(db: DbOrTx, tokenHash: string): Promise<void> {
  const now = new Date();
  await db.paymentLink.updateMany({
    where: { tokenHash, status: "PENDING", expiresAt: { gt: now } },
    data: { status: "OPENED", openedAt: now },
  });
}

export type ConfirmResult =
  | { ok: true; linkId: string; studentId: string }
  | { ok: false; error: "linkClosed" | "priceUnavailable" | "cannotContinue" };

/**
 * Saves the details typed on the join page and connects them to a student record.
 * It does not use up the link or give access to the group: only a confirmed payment does.
 */
export async function confirmJoin(db: Db, tokenHash: string, details: StudentInput): Promise<ConfirmResult> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const result = await db.$transaction((tx) => confirm(tx, tokenHash, details));
      if (result) return result;
    } catch (error) {
      // Someone used the same new phone number at the same moment. The next attempt finds that record.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }
  }
  throw new Error("Too many people are using this link at once");
}

/** Only requests at the very same moment need another attempt. */
const MAX_ATTEMPTS = 10;

/** Returns null when another request has just changed which student this is about. */
async function confirm(tx: DbOrTx, tokenHash: string, details: StudentInput): Promise<ConfirmResult | null> {
  const found = await tx.paymentLink.findFirst({
    where: { tokenHash, type: "ENROLMENT" },
    select: { id: true, studentId: true },
  });
  if (!found) return { ok: false, error: "linkClosed" };
  const bySamePhone = { where: { phone: details.phone } };
  const known = await tx.student.findUnique({ ...bySamePhone, select: { id: true } });
  const studentIds = [found.studentId, known?.id].filter((id) => id !== null && id !== undefined);
  if (studentIds.length > 0) await lockStudents(tx, studentIds);
  await lockLink(tx, found.id);

  // Read again: everything below must be true at the moment of saving.
  const link = await tx.paymentLink.findUniqueOrThrow({ where: { id: found.id }, include: joinInclude });
  if (joinState(link) !== "open") return { ok: false, error: "linkClosed" };

  const flag = (reviewReason: ReviewReason) =>
    tx.paymentLink.update({ where: { id: link.id }, data: { reviewReason, confirmedCountry: details.country } });

  const price = priceForLink(link, link.plan.prices, details.country);
  if (!price.ok) {
    await flag(price.reason);
    logger.warn("Join blocked", { linkId: link.id, reason: price.reason });
    return { ok: false, error: "priceUnavailable" };
  }

  const existing = await tx.student.findUnique({
    ...bySamePhone,
    select: {
      id: true,
      memberships: { where: { groupId: link.groupId, leftAt: null }, select: { id: true } },
      subscriptions: {
        where: { groupId: link.groupId, status: { in: ["ACTIVE", "PAST_DUE"] } },
        select: { id: true },
      },
    },
  });
  // Locking a student now, after the link, could block another request for ever. Start again instead.
  if ([link.studentId, existing?.id].some((id) => id && !studentIds.includes(id))) return null;
  if (existing && existing.memberships.length + existing.subscriptions.length > 0) {
    await flag("ALREADY_ENROLLED");
    logger.warn("Join blocked", { linkId: link.id, reason: "ALREADY_ENROLLED" });
    return { ok: false, error: "cannotContinue" };
  }

  const draftId = link.studentId ? await findDraft(tx, link.studentId, link.id) : null;
  let studentId: string;
  if (existing && existing.id !== draftId) {
    // Known student: use the record as it is. The manager sees any differences on the link's page.
    studentId = existing.id;
  } else if (draftId) {
    await tx.student.update({ where: { id: draftId }, data: studentData(details) });
    studentId = draftId;
  } else {
    studentId = (await tx.student.create({ data: studentData(details), select: { id: true } })).id;
  }

  const now = new Date();
  await tx.paymentLink.update({
    where: { id: link.id },
    data: {
      studentId,
      status: "OPENED",
      openedAt: link.openedAt ?? now,
      confirmedName: details.name,
      confirmedEmail: details.email,
      confirmedCountry: details.country,
      confirmedAt: now,
      reviewReason: null,
    },
  });
  if (draftId && draftId !== studentId) await tx.student.delete({ where: { id: draftId } });
  await recordAudit(tx, {
    actorId: null,
    action: "link.confirmed",
    entity: "PaymentLink",
    entityId: link.id,
    metadata: { studentId },
  });
  logger.info("Join details confirmed", { linkId: link.id, studentId });
  return { ok: true, linkId: link.id, studentId };
}

function studentData(details: StudentInput) {
  const { locale, timeZone } = MARKETS[details.country];
  return { ...details, locale, timeZone };
}

/**
 * The record this link created earlier, if nothing else uses it. When a visitor goes back to correct
 * a wrong phone number, that record is corrected too, instead of leaving a second one behind.
 */
async function findDraft(tx: DbOrTx, studentId: string, linkId: string): Promise<string | null> {
  const draft = await tx.student.findFirst({
    where: {
      id: studentId,
      status: "PENDING",
      subscriptions: { none: {} },
      memberships: { none: {} },
      links: { every: { id: linkId } },
    },
    select: { id: true },
  });
  return draft?.id ?? null;
}
