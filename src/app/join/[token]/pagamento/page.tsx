import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { getEnv } from "@/config/env";
import { isLocale, LOCALE_COOKIE, localeForCountry } from "@/config/markets";
import { getDb } from "@/server/db/client";
import { readToken } from "@/server/links/token";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { allowJoinStatus } from "@/server/rate-limit/join";
import { getCheckoutStatus } from "@/server/services/checkout";
import { Shell } from "../shell";
import { WaitForPayment } from "./wait-for-payment";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("checkout");
  return { title: t("title") };
}

/**
 * Where the student returns after the checkout. Opening this page proves nothing: it only shows what
 * the provider's verified message has already saved.
 */
export default async function CheckoutStatusPage({ params, searchParams }: PageProps<"/join/[token]/pagamento">) {
  const [{ token }, { sessao }] = await Promise.all([params, searchParams]);
  const tokenHash = readToken(token);
  if (!tokenHash || typeof sessao !== "string" || sessao.length > 255) notFound();

  const savedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const ip = getClientIp(await headers(), getEnv().TRUSTED_PROXY_HOPS);
  // Too many checks: show "waiting" and look again later, instead of an error after paying.
  const status = (await allowJoinStatus(ip)) ? await getCheckoutStatus(getDb(), tokenHash, sessao) : { state: "waiting" as const, country: null };
  if (!status) notFound();

  const locale = isLocale(savedLocale) ? savedLocale : localeForCountry(status.country);
  const [t, messages] = await Promise.all([getTranslations({ locale, namespace: "checkout" }), getMessages({ locale })]);

  switch (status.state) {
    case "waiting":
      return (
        <Shell locale={locale}>
          <NextIntlClientProvider locale={locale} messages={{ checkout: messages.checkout }}>
            <WaitForPayment />
          </NextIntlClientProvider>
        </Shell>
      );
    case "review":
    case "notPaid":
      return (
        <Shell locale={locale}>
          <h1 className="text-2xl font-semibold">{t(`${status.state}Title`)}</h1>
          <p className="mt-3">{t(`${status.state}Text`)}</p>
          {status.state === "notPaid" && (
            <Button asChild size="lg" className="mt-6 h-12 w-full text-base">
              <Link href={`/join/${token}`}>{t("tryAgain")}</Link>
            </Button>
          )}
        </Shell>
      );
    case "confirmed": {
      const { groupName, planName, whatsappInviteUrl, paidUntil, timeZone } = status;
      const date = paidUntil && new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone }).format(paidUntil);
      return (
        <Shell locale={locale}>
          <h1 className="text-2xl font-semibold">{t("confirmedTitle")}</h1>
          <p className="mt-3">{t("confirmedText", { group: groupName })}</p>
          {whatsappInviteUrl ? (
            <>
              <Button asChild size="lg" className="mt-6 h-12 w-full text-base">
                <a href={whatsappInviteUrl}>{t("openWhatsapp")}</a>
              </Button>
              <p className="mt-2 text-sm text-muted-foreground">{t("whatsappHelp")}</p>
            </>
          ) : (
            <p className="mt-3">{t("noWhatsapp")}</p>
          )}
          {date && <p className="mt-6 border-t pt-4 text-sm text-muted-foreground">{t("paidUntil", { plan: planName, date })}</p>}
        </Shell>
      );
    }
  }
}
