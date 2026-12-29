"use server";

import { refresh } from "next/cache";
import type { ActionResult, FormState } from "@/lib/form-state";
import { idSchema, text, toFormState } from "@/lib/validation";
import { managerAction } from "@/server/actions/manager-action";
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
    const result = await revokeLink(db, managerId, idSchema.parse(id));
    if (result !== "ok") return { error: result };
    refresh();
    return {};
  });
}

export async function regenerateLinkAction(id: string): Promise<ActionResult & { created?: SharedLink }> {
  return managerAction("link.regenerate", async ({ db, managerId, timeZone }) => {
    const result = await regenerateLink(db, managerId, idSchema.parse(id), timeZone);
    if (!result.ok) return { error: result.error };
    refresh();
    return { created: await shareLink(result.link, timeZone) };
  });
}
