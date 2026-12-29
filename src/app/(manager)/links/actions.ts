"use server";

import { refresh } from "next/cache";
import type { ActionResult, FormState } from "@/lib/form-state";
import { idSchema, text, toFormState } from "@/lib/validation";
import { managerAction } from "@/server/actions/manager-action";
import { getProviders } from "@/server/payments/registry";
import { closeCheckouts } from "@/server/services/checkout";
import { createLink, linkSchema, regenerateLink, revokeLink } from "@/server/services/links";
import { shareLink, type SharedLink } from "./share";

/** `created` holds the full address. It is sent once and cannot be read again later. */
export type CreateLinkState = FormState & { created?: SharedLink };

export async function createLinkAction(_previous: CreateLinkState, formData: FormData): Promise<CreateLinkState> {
  return managerAction("link.create", async ({ db, managerId, timeZone }): Promise<CreateLinkState> => {
    const parsed = linkSchema(timeZone).safeParse({
      groupId: text(formData, "groupId"),
      planId: text(formData, "planId"),
      name: text(formData, "name"),
      country: text(formData, "country"),
      phone: text(formData, "phone"),
      customAmount: text(formData, "customAmount"),
      customCurrency: text(formData, "customCurrency"),
      expiresOn: text(formData, "expiresOn"),
    });
    if (!parsed.success) return toFormState(parsed.error);
    const result = await createLink(db, managerId, parsed.data);
    if (!result.ok) return { error: "checkFields", fields: result.fields };
    return { created: await shareLink(result.link, timeZone) };
  });
}

export async function revokeLinkAction(id: string): Promise<ActionResult> {
  return managerAction("link.revoke", async ({ db, managerId }) => {
    const paymentLinkId = idSchema.parse(id);
    const result = await revokeLink(db, managerId, paymentLinkId);
    if (result !== "ok") return { error: result };
    await closeCheckouts(db, getProviders(), { paymentLinkId });
    refresh();
    return {};
  });
}

export async function regenerateLinkAction(id: string): Promise<ActionResult & { created?: SharedLink }> {
  return managerAction("link.regenerate", async ({ db, managerId, timeZone }) => {
    const paymentLinkId = idSchema.parse(id);
    const result = await regenerateLink(db, managerId, paymentLinkId, timeZone);
    if (!result.ok) return { error: result.error };
    await closeCheckouts(db, getProviders(), { paymentLinkId });
    refresh();
    return { created: await shareLink(result.link, timeZone) };
  });
}
