"use server";

import * as Sentry from "@sentry/nextjs";
import { refresh } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { getEnv } from "@/config/env";
import { LOCALE_COOKIE } from "@/config/markets";
import type { ActionResult, FormState } from "@/lib/form-state";
import { emailSchema, idSchema, text, toFormState } from "@/lib/validation";
import { startRenewal } from "@/server/actions/renew";
import { runAction } from "@/server/actions/run-action";
import { studentAction } from "@/server/actions/student-action";
import { signInStudent, signOutStudent } from "@/server/auth/student-session";
import { getDb } from "@/server/db/client";
import { canSendEmail } from "@/server/email/availability";
import { logger } from "@/server/logging/logger";
import { getProviders } from "@/server/payments/registry";
import { queueAccessEmails } from "@/server/queues/emails";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { allowAccessLink, allowAccessRequest } from "@/server/rate-limit/student-access";
import { findRenewalLink } from "@/server/services/renewals";
import { findStudentsToEmail } from "@/server/services/student-access";
import { cancelSubscription, getOverduePage } from "@/server/services/student-account";

const visitorIp = async () => getClientIp(await headers(), getEnv().TRUSTED_PROXY_HOPS);

export type AccessRequestState = FormState & { sentTo?: string };

/** The answer is the same, and takes the same time, whether or not the email belongs to a student. */
export async function requestAccessAction(_previous: AccessRequestState, formData: FormData): Promise<AccessRequestState> {
  return runAction("access.request", async (): Promise<AccessRequestState> => {
    const parsed = z.object({ email: emailSchema }).safeParse({ email: text(formData, "email") });
    if (!parsed.success) return toFormState(parsed.error);
    const { email } = parsed.data;
    if (!canSendEmail(getEnv())) return { error: "unexpected" };
    if (!(await allowAccessRequest(email, await visitorIp()))) return { error: "rateLimited" };
    after(async () => {
      try {
        await queueAccessEmails(await findStudentsToEmail(getDb(), email));
      } catch (error) {
        logger.error("Could not queue an access email", { error });
        Sentry.captureException(error);
      }
    });
    return { sentTo: email };
  });
}

/** Runs when the student presses the button. Opening the link does nothing, because email scanners open links too. */
export async function enterAction(token: string): Promise<FormState> {
  const result = await runAction("access.enter", async (): Promise<FormState & { entered?: true }> => {
    if (!(await allowAccessLink(await visitorIp()))) return { error: "rateLimited" };
    const student = await signInStudent(token);
    if (!student) {
      // Shows the page that explains why the link stopped working.
      refresh();
      return { error: "linkClosed" };
    }
    (await cookies()).set(LOCALE_COOKIE, student.locale, { maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    return { entered: true };
  });
  if ("entered" in result) redirect("/conta");
  return result;
}

export async function signOutAction(): Promise<void> {
  await runAction("access.signOut", async () => {
    await signOutStudent();
    return {};
  });
  redirect("/conta");
}

export async function cancelSubscriptionAction(id: string): Promise<ActionResult> {
  return studentAction("subscription.cancel", async ({ db, student }) => {
    const result = await cancelSubscription(db, getProviders(), student.id, idSchema.parse(id));
    if (result !== "ok") return { error: result };
    refresh();
    return {};
  });
}

export async function payOverdueAction(id: string): Promise<ActionResult> {
  const result = await studentAction("subscription.payOverdue", async ({ db, student }): Promise<ActionResult & { url?: string }> => {
    const url = await getOverduePage(db, getProviders(), student.id, idSchema.parse(id));
    return url ? { url } : { error: "nothingToPay" };
  });
  if ("url" in result && result.url) redirect(result.url);
  return result;
}

export async function renewFromAccountAction(subscriptionId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const result = await studentAction("subscription.renew", async ({ db, student }): Promise<FormState & { checkoutUrl?: string }> => {
    const link = await findRenewalLink(db, student.id, idSchema.parse(subscriptionId));
    if (!link) {
      refresh();
      return { error: "notFound" };
    }
    const { href } = new URL("/conta", getEnv().APP_URL);
    return startRenewal(
      {
        linkId: link.id,
        student,
        email: student.email,
        locale: await getLocale(),
        statusUrl: (reference) => `${href}/pagamento?sessao=${reference}`,
        cancelUrl: href,
      },
      formData,
    );
  });
  if ("checkoutUrl" in result && result.checkoutUrl) redirect(result.checkoutUrl);
  return result;
}
