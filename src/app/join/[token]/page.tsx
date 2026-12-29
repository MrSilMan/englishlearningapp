import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { describeMethods } from "@/components/student/describe-methods";
import { MessagePage } from "@/components/student/message-page";
import { Shell } from "@/components/student/shell";
import { getEnv } from "@/config/env";
import { COUNTRY_CODES, isLocale, LOCALE_COOKIE, localeForCountry, MARKETS, type Locale } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatMoney } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { convertSchedule, formatSchedule } from "@/lib/schedule";
import { getDb } from "@/server/db/client";
import { readToken } from "@/server/links/token";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { findMethods, getProviders } from "@/server/payments/registry";
import { allowJoinView } from "@/server/rate-limit/join";
import { getCheckoutStatus } from "@/server/services/checkout";
import { getJoinPage, type JoinState } from "@/server/services/join";
import { confirmJoinAction } from "./actions";
import { CHECKOUT_COOKIE } from "./checkout-cookie";
import { JoinForm } from "./join-form";
import { MarkOpened } from "./mark-opened";

/** Shown in WhatsApp's preview of the link, so it names no one. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("join");
  return { title: t("title") };
}

export default async function JoinPage({ params }: PageProps<"/join/[token]">) {
  const cookieJar = await cookies();
  const savedLocale = cookieJar.get(LOCALE_COOKIE)?.value;
  const pageLocale = (country: string | null) => (isLocale(savedLocale) ? savedLocale : localeForCountry(country));

  const ip = getClientIp(await headers(), getEnv().TRUSTED_PROXY_HOPS);
  if (!(await allowJoinView(ip))) return <Message state="limited" locale={pageLocale(null)} />;

  const { token } = await params;
  const tokenHash = readToken(token);
  const checkoutReference = cookieJar.get(CHECKOUT_COOKIE)?.value;
  const page = tokenHash && (await getJoinPage(getDb(), tokenHash, checkoutReference));
  if (!page) notFound();
  if (page.state === "paid" && checkoutReference && (await getCheckoutStatus(getDb(), { tokenHash }, checkoutReference))) {
    // The student who paid opens the link again: show the confirmation and the WhatsApp invite.
    redirect(`/join/${token}/pagamento?sessao=${encodeURIComponent(checkoutReference)}`);
  }
  const locale = pageLocale(page.country);
  if (page.state !== "open") return <Message state={page.state} locale={locale} />;

  const { group, plan, prices } = page;
  const [t, tInterval, messages] = await Promise.all([
    getTranslations({ locale, namespace: "join" }),
    getTranslations({ locale, namespace: "labels.perInterval" }),
    getMessages({ locale }),
  ]);
  const names = countryNames(locale);
  const onClock = (timeZone: string) =>
    formatSchedule(convertSchedule(group.schedule, group.timeZone, timeZone), locale);
  const groupCountry = COUNTRY_CODES.find((code) => MARKETS[code].timeZone === group.timeZone);
  const countries = await Promise.all(
    COUNTRY_CODES.map(async (code) => {
      const price = prices[code];
      const amount = price.ok && formatMoney(price.amount, price.currency, localeForCountry(code));
      const methods = price.ok ? findMethods(getProviders(), code, price.currency) : [];
      return {
        code,
        label: names[code],
        price: amount ? `${amount} ${tInterval(plan.interval)}` : null,
        methods: await describeMethods(methods, plan.interval, locale),
        schedule: onClock(MARKETS[code].timeZone),
        clock: t(`clock.${code}`),
      };
    }),
  );
  const { join, payment, form, fieldErrors, actionErrors } = messages;

  return (
    <Shell locale={locale}>
      <NextIntlClientProvider locale={locale} messages={{ join, payment, form, fieldErrors, actionErrors }}>
        <JoinForm
          action={confirmJoinAction.bind(null, token)}
          group={{
            name: group.name,
            description: group.description,
            level: group.level,
            teacherName: group.teacherName,
          }}
          planName={plan.name}
          countries={countries}
          groupClock={{
            schedule: onClock(group.timeZone),
            clock: groupCountry ? t(`clock.${groupCountry}`) : group.timeZone,
          }}
          defaults={{
            name: page.name ?? "",
            phone: page.phone ? formatPhone(page.phone) : "",
            country: page.country,
            email: page.email ?? "",
            method: page.method,
          }}
          validUntil={new Intl.DateTimeFormat(locale, {
            dateStyle: "short",
            timeStyle: "short",
            timeZone: page.country ? MARKETS[page.country].timeZone : group.timeZone,
          }).format(page.expiresAt)}
        />
        <MarkOpened token={token} />
      </NextIntlClientProvider>
    </Shell>
  );
}

async function Message({ state, locale }: { state: Exclude<JoinState, "open"> | "limited"; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "join" });
  return <MessagePage locale={locale} title={t(`${state}Title`)} text={t(`${state}Text`)} />;
}
