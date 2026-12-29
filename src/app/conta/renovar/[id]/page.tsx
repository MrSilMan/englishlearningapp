import type { Metadata } from "next";
import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { describeMethods } from "@/components/student/describe-methods";
import { MessagePage } from "@/components/student/message-page";
import { RenewalForm } from "@/components/student/renewal-form";
import { RenewalSummary } from "@/components/student/renewal-summary";
import { Shell } from "@/components/student/shell";
import { Button } from "@/components/ui/button";
import { requireStudent } from "@/server/auth/student-session";
import { getDb } from "@/server/db/client";
import { findRenewalMethods, getProviders } from "@/server/payments/registry";
import { getRenewalOffer } from "@/server/services/renewals";
import { renewFromAccountAction } from "../../actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("renew");
  return { title: t("title") };
}

export default async function RenewSubscriptionPage({ params }: PageProps<"/conta/renovar/[id]">) {
  const student = await requireStudent();
  const { id } = await params;
  const [offer, t, tCheckout, locale] = await Promise.all([
    getRenewalOffer(getDb(), student.id, id),
    getTranslations("renew"),
    getTranslations("checkout"),
    getLocale(),
  ]);
  const back = (
    <Button asChild variant="outline" size="lg" className="mt-6 h-12 w-full text-base">
      <Link href="/conta">{tCheckout("openAccount")}</Link>
    </Button>
  );
  if (!offer) {
    return (
      <MessagePage locale={locale} title={t("tooEarlyTitle")} text={t("tooEarlyText")}>
        {back}
      </MessagePage>
    );
  }
  const [first, ...others] = await describeMethods(
    findRenewalMethods(getProviders(), offer.currency),
    offer.interval,
    locale,
  );
  const { join, renew, payment, form, fieldErrors, actionErrors } = await getMessages();
  return (
    <Shell locale={locale}>
      <RenewalSummary offer={offer} locale={locale} />
      {first ? (
        <NextIntlClientProvider messages={{ join, renew, payment, form, fieldErrors, actionErrors }}>
          <RenewalForm action={renewFromAccountAction.bind(null, id)} methods={[first, ...others]} />
        </NextIntlClientProvider>
      ) : (
        <p>{t("noMethod")}</p>
      )}
      {back}
    </Shell>
  );
}
