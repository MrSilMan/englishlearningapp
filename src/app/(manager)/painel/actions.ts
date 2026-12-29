"use server";

import { refresh } from "next/cache";
import type { ActionResult } from "@/lib/form-state";
import { idSchema } from "@/lib/validation";
import { managerAction } from "@/server/actions/manager-action";
import { resolvePayment } from "@/server/services/payments";
import { createRenewalAddress } from "@/server/services/renewals";
import { shareRenewal } from "./share-renewal";

export async function resolvePaymentAction(id: string): Promise<ActionResult> {
  return managerAction("payment.resolve", async ({ db, managerId }) => {
    const result = await resolvePayment(db, managerId, idSchema.parse(id));
    if (result !== "ok") return { error: result };
    refresh();
    return {};
  });
}

export type SendRenewalResult = ActionResult & { share?: { url: string; whatsappUrl: string } };

export async function sendRenewalAction(id: string): Promise<SendRenewalResult> {
  return managerAction("renewal.send", async ({ db, managerId }) => {
    const result = await createRenewalAddress(db, managerId, idSchema.parse(id));
    if (!result.ok) return { error: result.error };
    refresh();
    return { share: await shareRenewal(result.renewal) };
  });
}
