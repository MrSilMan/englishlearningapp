import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { MarkOpened } from "@/app/join/[token]/mark-opened";
import { describeMethods } from "@/components/student/describe-methods";
import { MessagePage } from "@/components/student/message-page";
import { RenewalForm } from "@/components/student/renewal-form";
import { RenewalSummary } from "@/components/student/renewal-summary";
import { Shell } from "@/components/student/shell";
import { getEnv } from "@/config/env";
import { isLocale, LOCALE_COOKIE, localeForCountry } from "@/config/markets";
import { getDb } from "@/server/db/client";
import { readToken } from "@/server/links/token";
import { findRenewalMethods, getProviders } from "@/server/payments/registry";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { allowJoinView } from "@/server/rate-limit/join";
import { getRenewalPage } from "@/server/services/renewals";
import { renewAction } from "./actions";

/** Shown in WhatsApp's preview of the link, so it names no one. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("renew");
  return { title: t("title") };
}

export default async function RenewalPage({ params }: PageProps<"/renovar/[token]">) {
  const saved = (await cookies()).get(LOCALE_COOKIE)?.value;
  const localeOf = (country: string | null) => (isLocale(saved) ? saved : localeForCountry(country));
  const { token } = await params;

  if (!(await allowJoinView(getClientIp(await headers(), getEnv().TRUSTED_PROXY_HOPS)))) {
    const locale = localeOf(null);
    const t = await getTranslations({ locale, namespace: "join" });
    return <MessagePage locale={locale} title={t("limitedTitle")} text={t("limitedText")} />;
  }

  const tokenHash = readToken(token);
  const page = tokenHash && (await getRenewalPage(getDb(), tokenHash));
  const locale = localeOf(page ? page.offer.country : null);
  const t = await getTranslations({ locale, namespace: "renew" });
  if (!page) return <MessagePage locale={locale} title={t("closedTitle")} text={t("replacedText")} />;
  if (page.state !== "open") {
    return <MessagePage locale={locale} title={t(`${page.state}Title`)} text={t(`${page.state}Text`)} />;
  }

  const { offer } = page;
  const [first, ...others] = await describeMethods(
    findRenewalMethods(getProviders(), offer.currency),
    offer.interval,
    locale,
  );
  const { join, renew, payment, form, fieldErrors, actionErrors } = await getMessages({ locale });
  return (
    <Shell locale={locale}>
      <RenewalSummary offer={offer} locale={locale} />
      {first ? (
        <NextIntlClientProvider locale={locale} messages={{ join, renew, payment, form, fieldErrors, actionErrors }}>
          <RenewalForm action={renewAction.bind(null, token)} methods={[first, ...others]} />
        </NextIntlClientProvider>
      ) : (
        <p>{t("noMethod")}</p>
      )}
      <MarkOpened token={token} />
    </Shell>
  );
}
