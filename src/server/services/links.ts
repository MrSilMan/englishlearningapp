import { z } from "zod";
import { COUNTRY_CODES, countryFromPhone, CURRENCIES, isCountryCode, MARKETS, type CountryCode } from "@/config/markets";
import type { LinkStatus, Prisma } from "@/generated/prisma/client";
import type { ActionError, FieldError } from "@/lib/form-state";
import { linkState } from "@/lib/link-state";
import { MAX_AMOUNT, parseAmount } from "@/lib/money";
import { parsePhone } from "@/lib/phone";
import { addDays, calendarDate, endOfDay } from "@/lib/time-zone";
import { fieldError, optionalText } from "@/lib/validation";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockLink } from "@/server/db/locks";
import { createToken } from "@/server/links/token";
import { logger } from "@/server/logging/logger";
import { recordAudit } from "./audit";
import { priceForLink } from "./pricing";

export const LINKS_PER_PAGE = 25;
const DEFAULT_LINK_DAYS = 7;
const MAX_LINK_DAYS = 365;

/** The date a new link expires if the manager does not choose one, as YYYY-MM-DD. */
export function defaultExpiry(timeZone: string, now = new Date()): string {
  return addDays(calendarDate(now, timeZone), DEFAULT_LINK_DAYS);
}

/** `timeZone` is the manager's: a link works until the end of the chosen day there. */
export function linkSchema(timeZone: string, now = new Date()) {
  const id = z.string().min(1, fieldError("required")).max(64);
  return z
    .object({
      groupId: id,
      planId: id,
      name: optionalText(120),
      country: z.union([z.literal("").transform(() => null), z.enum(COUNTRY_CODES)]),
      phone: z.string().trim().max(40, fieldError("phone")),
      customAmount: z.string().trim(),
      customCurrency: z.union([z.literal("").transform(() => null), z.enum(CURRENCIES)]),
      expiresOn: z.iso.date(fieldError("date")),
    })
    .transform((input, context) => {
      const { phone, customAmount, customCurrency, expiresOn, ...link } = input;
      const problem = (field: keyof typeof input, message: FieldError) =>
        context.addIssue({ code: "custom", path: [field], message });

      const prefillPhone = phone ? parsePhone(phone, link.country ?? undefined) : null;
      if (phone && !prefillPhone) problem("phone", "phone");

      let price: { amount: number; currency: string } | null = null;
      if (customAmount && !customCurrency) {
        problem("customCurrency", "required");
      } else if (customAmount && customCurrency) {
        const amount = parseAmount(customAmount, customCurrency);
        if (amount === null || amount === 0) problem("customAmount", "amount");
        else if (amount > MAX_AMOUNT) problem("customAmount", "amountTooLarge");
        else price = { amount, currency: customCurrency };
        if (link.country && MARKETS[link.country].currency !== customCurrency) {
          problem("customCurrency", "currencyMismatch");
        }
      }

      const today = calendarDate(now, timeZone);
      if (expiresOn < today || expiresOn > addDays(today, MAX_LINK_DAYS)) problem("expiresOn", "datePast");

      return { ...link, phone: prefillPhone, price, expiresAt: endOfDay(expiresOn, timeZone) };
    });
}
export type LinkInput = z.output<ReturnType<typeof linkSchema>>;

type TargetProblem = Extract<FieldError & ActionError, string>;

/** Checks that a student could really use this link today. Payment checks all of it again. */
async function findTargetProblem(
  tx: DbOrTx,
  link: {
    groupId: string;
    planId: string;
    country: string | null;
    customAmount: number | null;
    customCurrency: string | null;
  },
): Promise<TargetProblem | null> {
  const group = await tx.group.findUnique({
    where: { id: link.groupId },
    select: { archivedAt: true, capacity: true, _count: { select: { memberships: { where: { leftAt: null } } } } },
  });
  const plan = await tx.plan.findUnique({ where: { id: link.planId }, include: { prices: true } });
  if (!group || group.archivedAt) return "groupUnavailable";
  if (group.capacity !== null && group._count.memberships >= group.capacity) return "groupFull";
  if (!plan?.active) return "planUnavailable";
  if (isCountryCode(link.country) && !priceForLink(link, plan.prices, link.country).ok) return "planPriceMissing";
  return null;
}

const PROBLEM_FIELDS: Record<string, string> = { groupUnavailable: "groupId", groupFull: "groupId" };

/** What the manager needs to send a link. The token exists only here: it is never stored or logged. */
export type NewLink = {
  id: string;
  token: string;
  expiresAt: Date;
  groupName: string;
  name: string | null;
  phone: string | null;
  country: CountryCode | null;
};

async function insertLink(tx: DbOrTx, data: Prisma.PaymentLinkUncheckedCreateInput): Promise<NewLink> {
  const { token, tokenHash } = createToken();
  const link = await tx.paymentLink.create({
    data: { ...data, tokenHash },
    include: { group: { select: { name: true } } },
  });
  const country = isCountryCode(link.prefillCountry) ? link.prefillCountry : null;
  return {
    id: link.id,
    token,
    expiresAt: link.expiresAt,
    groupName: link.group.name,
    name: link.prefillName,
    phone: link.prefillPhone,
    country: country ?? countryFromPhone(link.prefillPhone ?? ""),
  };
}

export async function createLink(
  db: Db,
  actorId: string,
  input: LinkInput,
): Promise<{ ok: true; link: NewLink } | { ok: false; fields: Record<string, FieldError> }> {
  const { groupId, planId, country, price, expiresAt } = input;
  const custom = { customAmount: price?.amount ?? null, customCurrency: price?.currency ?? null };
  return db.$transaction(async (tx) => {
    const problem = await findTargetProblem(tx, { groupId, planId, country, ...custom });
    if (problem) return { ok: false, fields: { [PROBLEM_FIELDS[problem] ?? "planId"]: problem } };

    const link = await insertLink(tx, {
      type: "ENROLMENT",
      groupId,
      planId,
      prefillName: input.name,
      prefillPhone: input.phone,
      prefillCountry: country,
      ...custom,
      expiresAt,
      createdById: actorId,
    });
    await recordAudit(tx, { actorId, action: "link.created", entity: "PaymentLink", entityId: link.id });
    logger.info("Link created", { linkId: link.id, groupId, planId });
    return { ok: true, link };
  });
}

/** Stops a link that has not been paid. */
export async function revokeLink(db: Db, actorId: string, id: string): Promise<ActionError | "ok"> {
  return db.$transaction(async (tx) => {
    await lockLink(tx, id);
    const link = await tx.paymentLink.findUnique({ where: { id } });
    if (!link) return "notFound";
    const state = linkState(link);
    if (state === "PAID") return "linkPaid";
    if (state === "REVOKED" || state === "EXPIRED") return "linkClosed";
    await tx.paymentLink.update({ where: { id }, data: { status: "REVOKED" } });
    await recordAudit(tx, { actorId, action: "link.revoked", entity: "PaymentLink", entityId: id });
    logger.info("Link revoked", { linkId: id });
    return "ok";
  });
}

/**
 * Replaces an enrolment link with a new one for the same group, plan, price and student.
 * The old link stays in the list as revoked, so its address explains what happened.
 */
export async function regenerateLink(
  db: Db,
  actorId: string,
  id: string,
  timeZone: string,
): Promise<{ ok: true; link: NewLink } | { ok: false; error: ActionError }> {
  return db.$transaction(async (tx) => {
    await lockLink(tx, id);
    const old = await tx.paymentLink.findFirst({ where: { id, type: "ENROLMENT" } });
    if (!old) return { ok: false, error: "notFound" };
    if (old.status === "PAID") return { ok: false, error: "linkPaid" };

    const { groupId, planId, prefillName, prefillPhone, prefillCountry, customAmount, customCurrency } = old;
    const target = { groupId, planId, customAmount, customCurrency };
    const problem = await findTargetProblem(tx, { ...target, country: prefillCountry });
    if (problem) return { ok: false, error: problem };

    await tx.paymentLink.update({ where: { id }, data: { status: "REVOKED" } });
    const link = await insertLink(tx, {
      type: "ENROLMENT",
      ...target,
      prefillName,
      prefillPhone,
      prefillCountry,
      expiresAt: endOfDay(defaultExpiry(timeZone), timeZone),
      createdById: actorId,
    });
    const metadata = { replacedBy: link.id };
    await recordAudit(tx, { actorId, action: "link.regenerated", entity: "PaymentLink", entityId: id, metadata });
    logger.info("Link regenerated", { linkId: id, newLinkId: link.id });
    return { ok: true, link };
  });
}

/** "UNPAID" joins the two states of a link that still works: not opened yet, and opened. */
export type LinkFilter = LinkStatus | "UNPAID";

/** The database condition for each state in `linkState`. */
function whereState(state: LinkFilter | undefined, now: Date): Prisma.PaymentLinkWhereInput {
  switch (state) {
    case undefined:
      return {};
    case "UNPAID":
      return { status: { in: ["PENDING", "OPENED"] }, expiresAt: { gt: now } };
    case "PENDING":
    case "OPENED":
      return { status: state, expiresAt: { gt: now } };
    case "EXPIRED":
      return { OR: [{ status: "EXPIRED" }, { status: { in: ["PENDING", "OPENED"] }, expiresAt: { lte: now } }] };
    default:
      return { status: state };
  }
}

const linkDetails = {
  group: { select: { id: true, name: true } },
  plan: { select: { name: true } },
  student: { select: { id: true, name: true, phone: true, email: true, country: true, status: true } },
} satisfies Prisma.PaymentLinkInclude;

const whereEnrolment = (state: LinkFilter | undefined, now: Date) => ({ type: "ENROLMENT" as const, ...whereState(state, now) });

/** Enrolment links that a student can still pay. */
export const countUnpaidLinks = (db: DbOrTx, now = new Date()) =>
  db.paymentLink.count({ where: whereEnrolment("UNPAID", now) });

export async function listLinks(db: DbOrTx, filters: { state?: LinkFilter }, requestedPage = 1) {
  const now = new Date();
  const where = whereEnrolment(filters.state, now);
  const total = await db.paymentLink.count({ where });
  const pages = Math.max(1, Math.ceil(total / LINKS_PER_PAGE));
  const page = Math.min(Math.max(1, requestedPage), pages);
  const rows = await db.paymentLink.findMany({
    where,
    include: linkDetails,
    omit: { tokenHash: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LINKS_PER_PAGE,
    skip: (page - 1) * LINKS_PER_PAGE,
  });
  return { links: rows.map((link) => ({ ...link, state: linkState(link, now) })), total, page, pages };
}

export async function getLink(db: DbOrTx, id: string) {
  const link = await db.paymentLink.findFirst({
    where: { id, type: "ENROLMENT" },
    include: linkDetails,
    omit: { tokenHash: true },
  });
  if (!link) return null;
  const { student } = link;
  return {
    ...link,
    state: linkState(link),
    /** The student already had a record, and typed something else on the join page. */
    hasNewDetails:
      student !== null &&
      student.status !== "ANONYMISED" &&
      link.confirmedAt !== null &&
      (student.name !== link.confirmedName ||
        student.email !== link.confirmedEmail ||
        student.country !== link.confirmedCountry),
  };
}
