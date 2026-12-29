"use server";

import { refresh } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getEnv } from "@/config/env";
import { isLocale, LOCALE_COOKIE, localeForCountry } from "@/config/markets";
import type { FormState } from "@/lib/form-state";
import { startRenewal } from "@/server/actions/renew";
import { runAction } from "@/server/actions/run-action";
import { getDb } from "@/server/db/client";
import { readToken } from "@/server/links/token";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { allowJoinSubmit } from "@/server/rate-limit/join";
import { getRenewalPage } from "@/server/services/renewals";

export async function renewAction(token: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const result = await runAction("renewal.start", async (): Promise<FormState & { checkoutUrl?: string }> => {
    const tokenHash = readToken(token);
    if (!tokenHash) return { error: "linkClosed" };
    const { TRUSTED_PROXY_HOPS, APP_URL } = getEnv();
    if (!(await allowJoinSubmit(tokenHash, getClientIp(await headers(), TRUSTED_PROXY_HOPS)))) return { error: "rateLimited" };

    const page = await getRenewalPage(getDb(), tokenHash);
    if (page?.state !== "open") {
      // Shows the page that explains why the link stopped working.
      refresh();
      return { error: "linkClosed" };
    }
    const saved = (await cookies()).get(LOCALE_COOKIE)?.value;
    const url = new URL(`/renovar/${token}`, APP_URL).href;
    return startRenewal(
      {
        linkId: page.linkId,
        student: page.student,
        email: null,
        locale: isLocale(saved) ? saved : localeForCountry(page.offer.country),
        statusUrl: (reference) => `${url}/pagamento?sessao=${reference}`,
        cancelUrl: url,
      },
      formData,
    );
  });
  if ("checkoutUrl" in result && result.checkoutUrl) redirect(result.checkoutUrl);
  return result;
}
