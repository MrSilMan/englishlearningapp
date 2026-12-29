"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/form-state";
import { idSchema, text, toFormState } from "@/lib/validation";
import { managerAction } from "@/server/actions/manager-action";
import { createPlan, planSchema, updatePlan } from "@/server/services/plans";
import { PRICE_SLOTS } from "@/server/services/pricing";

/** Creates a plan when `id` is null. */
export async function savePlanAction(id: string | null, _previous: FormState, formData: FormData): Promise<FormState> {
  const result = await managerAction("plan.save", async ({ db, managerId }) => {
    const parsed = planSchema.safeParse({
      name: text(formData, "name"),
      interval: text(formData, "interval"),
      active: formData.get("active") === "on",
      prices: Object.fromEntries(PRICE_SLOTS.map(({ key }) => [key, text(formData, `prices.${key}`)])),
    });
    if (!parsed.success) return toFormState(parsed.error);
    if (id === null) return createPlan(db, managerId, parsed.data);
    const planId = idSchema.parse(id);
    const updated = await updatePlan(db, managerId, planId, parsed.data);
    if (updated === "intervalLocked") {
      return { error: "checkFields" as const, fields: { interval: "intervalLocked" as const } };
    }
    return updated === "ok" ? { id: planId } : { error: updated };
  });
  if (!("id" in result)) return result;
  refresh();
  redirect("/planos");
}
