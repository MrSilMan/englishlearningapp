"use server";

import { refresh } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getEnv } from "@/config/env";
import { LOCALE_COOKIE, localeForCountry } from "@/config/markets";
import type { FormState } from "@/lib/form-state";
import { text, toFormState } from "@/lib/validation";
import { runAction } from "@/server/actions/run-action";
import { getManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { readToken } from "@/server/links/token";
import { getProviders } from "@/server/payments/registry";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { allowJoinSubmit, allowJoinView, allowPaymentRequest } from "@/server/rate-limit/join";
import { paymentChoiceSchema, startCheckout } from "@/server/services/checkout";
import { confirmJoin, markLinkOpened } from "@/server/services/join";
import { studentSchema } from "@/server/services/students";
import { CHECKOUT_COOKIE } from "./checkout-cookie";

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

/** `done` means the details are saved but there is no way to pay online from that country. */
export type JoinFormState = FormState & { done?: true };

export async function confirmJoinAction(
  token: string,
  _previous: JoinFormState,
  formData: FormData,
): Promise<JoinFormState> {
  const result = await runAction("join.confirm", async (): Promise<JoinFormState & { checkoutUrl?: string }> => {
    const tokenHash = readToken(token);
    if (!tokenHash) return { error: "linkClosed" };
    if (!(await allowJoinSubmit(tokenHash, await visitorIp()))) return { error: "rateLimited" };

    const parsed = studentSchema.safeParse({
      name: text(formData, "name"),
      phone: text(formData, "phone"),
      country: text(formData, "country"),
      email: text(formData, "email"),
    });
    const choice = paymentChoiceSchema(parsed.data?.phone ?? null).safeParse({
      method: text(formData, "method"),
      payerPhone: text(formData, "payerPhone"),
    });
    if (!parsed.success || !choice.success) {
      return toFormState({ issues: [...(parsed.error?.issues ?? []), ...(choice.error?.issues ?? [])] });
    }

    const { country, email } = parsed.data;
    const { method, payerPhone } = choice.data;
    if (payerPhone && !(await allowPaymentRequest(payerPhone))) return { error: "rateLimited" };

    const confirmed = await confirmJoin(getDb(), tokenHash, parsed.data);
    if (!confirmed.ok) {
      // Shows the page that explains why the link stopped working.
      if (confirmed.error === "linkClosed") refresh();
      return { error: confirmed.error };
    }
    const cookieJar = await cookies();
    cookieJar.set(LOCALE_COOKIE, localeForCountry(country), { maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });

    const { APP_URL } = getEnv();
    const joinUrl = new URL(`/join/${token}`, APP_URL);
    const checkout = await startCheckout(getDb(), getProviders(), {
      linkId: confirmed.linkId,
      studentId: confirmed.studentId,
      country,
      locale: localeForCountry(country),
      email,
      method,
      payerPhone,
      // Not URLSearchParams: Stripe needs to find its placeholder exactly as written.
      statusUrl: (reference) => `${joinUrl.href}/pagamento?sessao=${reference}`,
      cancelUrl: joinUrl.href,
    });
    if (!checkout.ok) {
      if (checkout.error === "noMethod") return { done: true };
      if (checkout.error === "linkClosed" || checkout.error === "methodUnavailable") refresh();
      return { error: checkout.error };
    }
    cookieJar.set(CHECKOUT_COOKIE, checkout.reference, {
      path: joinUrl.pathname,
      maxAge: 60 * 60 * 24,
      httpOnly: true,
      sameSite: "lax",
      secure: joinUrl.protocol === "https:",
    });
    return { checkoutUrl: checkout.url };
  });
  if ("checkoutUrl" in result && result.checkoutUrl) redirect(result.checkoutUrl);
  return result;
}
