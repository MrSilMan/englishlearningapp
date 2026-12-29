import { z } from "zod";
import { PlanInterval } from "@/generated/prisma/client";
import { MAX_AMOUNT, parseAmount } from "@/lib/money";
import { fieldError, requiredText } from "@/lib/validation";
import type { Db, DbOrTx } from "@/server/db/client";
import { recordAudit } from "./audit";
import { countriesWithoutPrice, PRICE_SLOTS } from "./pricing";

type PriceInput = { country: string | null; currency: string; amount: number };

/** One typed amount per price slot. The currency comes from the market list, never from the form. */
const pricesSchema = z.record(z.string(), z.string()).transform((typed, context) => {
  const prices: PriceInput[] = [];
  let hasErrors = false;
  for (const { key, country, currency } of PRICE_SLOTS) {
    const text = typed[key]?.trim();
    if (!text) continue;
    const amount = parseAmount(text, currency);
    if (amount !== null && amount > 0 && amount <= MAX_AMOUNT) {
      prices.push({ country, currency, amount });
      continue;
    }
    hasErrors = true;
    const message = fieldError(amount !== null && amount > MAX_AMOUNT ? "amountTooLarge" : "amount");
    context.addIssue({ code: "custom", path: [key], message });
  }
  if (prices.length === 0 && !hasErrors) {
    context.addIssue({ code: "custom", path: ["default"], message: fieldError("priceRequired") });
  }
  return prices;
});

export const planSchema = z.object({
  name: requiredText(100),
  interval: z.enum(PlanInterval),
  active: z.boolean(),
  prices: pricesSchema,
});
export type PlanInput = z.output<typeof planSchema>;

const priceFields = { country: true, currency: true, amount: true } as const;

export async function listPlans(db: DbOrTx) {
  const plans = await db.plan.findMany({ include: { prices: { select: priceFields } } });
  // Active plans first, then by name.
  plans.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "pt"));
  return plans.map((plan) => ({
    ...plan,
    // Same order as the form: the default price first.
    prices: PRICE_SLOTS.flatMap(({ country }) => plan.prices.find((price) => price.country === country) ?? []),
    countriesWithoutPrice: countriesWithoutPrice(plan.prices),
  }));
}

export async function getPlan(db: DbOrTx, id: string) {
  const plan = await db.plan.findUnique({
    where: { id },
    include: { prices: { select: priceFields }, _count: { select: { subscriptions: true } } },
  });
  if (!plan) return null;
  const { _count, ...details } = plan;
  return { ...details, isIntervalLocked: _count.subscriptions > 0 };
}

export async function createPlan(db: Db, actorId: string, input: PlanInput): Promise<{ id: string }> {
  const { prices, ...plan } = input;
  return db.$transaction(async (tx) => {
    const { id } = await tx.plan.create({ data: { ...plan, prices: { create: prices } } });
    await recordAudit(tx, { actorId, action: "plan.created", entity: "Plan", entityId: id, metadata: input });
    return { id };
  });
}

export type UpdatePlanResult = "ok" | "notFound" | "intervalLocked";

/** Current students keep the amount saved on their subscription. */
export async function updatePlan(db: Db, actorId: string, id: string, input: PlanInput): Promise<UpdatePlanResult> {
  const { prices, ...plan } = input;
  return db.$transaction(async (tx) => {
    // The lock makes two simultaneous saves run one after the other.
    const [current] = await tx.$queryRaw<{ interval: PlanInterval }[]>`
      SELECT "interval" FROM "Plan" WHERE "id" = ${id} FOR UPDATE`;
    if (!current) return "notFound";
    // Subscriptions take their billing cycle from the plan, so changing it would change what students agreed to.
    if (current.interval !== plan.interval && (await tx.subscription.count({ where: { planId: id } })) > 0) {
      return "intervalLocked";
    }
    await tx.planPrice.deleteMany({ where: { planId: id } });
    await tx.plan.update({ where: { id }, data: { ...plan, prices: { create: prices } } });
    await recordAudit(tx, { actorId, action: "plan.updated", entity: "Plan", entityId: id, metadata: input });
    return "ok";
  });
}
