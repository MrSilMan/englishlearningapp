"use server";

import { refresh } from "next/cache";
import { cookies, headers } from "next/headers";
import { getEnv } from "@/config/env";
import { LOCALE_COOKIE, localeForCountry } from "@/config/markets";
import type { FormState } from "@/lib/form-state";
import { text, toFormState } from "@/lib/validation";
import { runAction } from "@/server/actions/run-action";
import { getManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { readToken } from "@/server/links/token";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { allowJoinSubmit, allowJoinView } from "@/server/rate-limit/join";
import { confirmJoin, markLinkOpened } from "@/server/services/join";
import { studentSchema } from "@/server/services/students";

const visitorIp = async () => getClientIp(await headers(), getEnv().TRUSTED_PROXY_HOPS);

/**
 * Called by the page's script, not by loading the page: WhatsApp loads every link to build a preview,
 * and that must not count as the student opening it. Neither does the manager checking a link.
 */
export async function openLinkAction(token: string): Promise<void> {
  await runAction("join.open", async () => {
    const tokenHash = readToken(token);
    if (tokenHash && (await allowJoinView(await visitorIp())) && !(await getManager())) {
      await markLinkOpened(getDb(), tokenHash);
    }
    return {};
  });
}

export type JoinFormState = FormState & { done?: true };

export async function confirmJoinAction(
  token: string,
  _previous: JoinFormState,
  formData: FormData,
): Promise<JoinFormState> {
  return runAction("join.confirm", async (): Promise<JoinFormState> => {
    const tokenHash = readToken(token);
    if (!tokenHash) return { error: "linkClosed" };
    if (!(await allowJoinSubmit(tokenHash, await visitorIp()))) return { error: "rateLimited" };

    const parsed = studentSchema.safeParse({
      name: text(formData, "name"),
      phone: text(formData, "phone"),
      country: text(formData, "country"),
      email: text(formData, "email"),
    });
    if (!parsed.success) return toFormState(parsed.error);

    const result = await confirmJoin(getDb(), tokenHash, parsed.data);
    if (!result.ok) {
      // Shows the page that explains why the link stopped working.
      if (result.error === "linkClosed") refresh();
      return { error: result.error };
    }
    (await cookies()).set(LOCALE_COOKIE, localeForCountry(parsed.data.country), {
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
    return { done: true };
  });
}
