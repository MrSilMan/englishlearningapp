import { afterAll, beforeAll, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { createPlan, getPlan, listPlans, planSchema, updatePlan } from "@/server/services/plans";
import { createGroupRow, createManager, createStudentRow, createSubscriptionRow } from "./factories";

const db = getDb();
let actor: string;

beforeAll(async () => {
  actor = await createManager();
});
afterAll(() => getPool().end());

const plan = (prices: Record<string, string>, interval = "MONTH") =>
  planSchema.parse({ name: "Plano", interval, active: true, prices });

it("replaces the prices, and removes the ones left empty", async () => {
  const { id } = await createPlan(db, actor, plan({ default: "25", AO: "20.000", PT: "30" }));
  expect(await updatePlan(db, actor, id, plan({ default: "27,50", BR: "120" }))).toBe("ok");
  const saved = (await listPlans(db)).find((item) => item.id === id);
  expect(saved?.prices).toEqual([
    { country: null, currency: "EUR", amount: 2750 },
    { country: "BR", currency: "BRL", amount: 12_000 },
  ]);
  expect(saved?.countriesWithoutPrice).toEqual(["AO"]);
  // Price changes can be traced.
  const [, change] = await db.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } });
  expect(change).toMatchObject({ action: "plan.updated", actorId: actor, metadata: { prices: saved?.prices } });
  expect(await updatePlan(db, actor, "missing", plan({ default: "1" }))).toBe("notFound");
});

it("saves twice at the same time without mixing the prices", async () => {
  const { id } = await createPlan(db, actor, plan({ default: "25" }));
  const results = await Promise.all(["10", "20", "30"].map((price) => updatePlan(db, actor, id, plan({ default: price, AO: price }))));
  expect(results).toEqual(["ok", "ok", "ok"]);
  const prices = (await getPlan(db, id))!.prices;
  expect(prices).toHaveLength(2);
  expect(prices[0]!.amount).toBe(prices[1]!.amount);
});

it("does not change what current students pay or how often", async () => {
  const { id } = await createPlan(db, actor, plan({ AO: "20.000" }));
  const [group, student] = await Promise.all([createGroupRow(), createStudentRow()]);
  const subscription = await createSubscriptionRow({ studentId: student.id, groupId: group.id, planId: id });

  expect(await updatePlan(db, actor, id, plan({ AO: "99.000" }, "YEAR"))).toBe("intervalLocked");
  expect((await getPlan(db, id))?.prices[0]?.amount).toBe(2_000_000);

  expect(await updatePlan(db, actor, id, plan({ AO: "99.000" }))).toBe("ok");
  expect((await db.subscription.findUniqueOrThrow({ where: { id: subscription.id } })).amount).toBe(2_000_000);
  expect((await getPlan(db, id))?.isIntervalLocked).toBe(true);
});
