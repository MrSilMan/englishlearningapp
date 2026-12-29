"use server";

import { refresh } from "next/cache";
import type { ActionResult } from "@/lib/form-state";
import { idSchema } from "@/lib/validation";
import { managerAction } from "@/server/actions/manager-action";
import { resolvePayment } from "@/server/services/payments";

export async function resolvePaymentAction(id: string): Promise<ActionResult> {
  return managerAction("payment.resolve", async ({ db, managerId }) => {
    const result = await resolvePayment(db, managerId, idSchema.parse(id));
    if (result !== "ok") return { error: result };
    refresh();
    return {};
  });
}
