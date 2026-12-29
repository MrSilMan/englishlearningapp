import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { MessagePage } from "@/components/student/message-page";
import { Button } from "@/components/ui/button";
import { getEnv } from "@/config/env";
import { getDb } from "@/server/db/client";
import { readToken } from "@/server/links/token";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { allowAccessLink } from "@/server/rate-limit/student-access";
import { ACCESS_LINK_MINUTES, isAccessLinkOpen } from "@/server/services/student-access";
import { enterAction } from "../../actions";
import { EnterForm } from "./enter-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("access");
  return { title: t("title") };
}

export default async function AccessLinkPage({ params }: PageProps<"/conta/acesso/[token]">) {
  const { token } = await params;
  const [t, tJoin, locale] = await Promise.all([getTranslations("access"), getTranslations("join"), getLocale()]);
  if (!(await allowAccessLink(getClientIp(await headers(), getEnv().TRUSTED_PROXY_HOPS)))) {
    return <MessagePage locale={locale} title={tJoin("limitedTitle")} text={tJoin("limitedText")} />;
  }

  const tokenHash = readToken(token);
  if (!tokenHash || !(await isAccessLinkOpen(getDb(), tokenHash))) {
    return (
      <MessagePage locale={locale} title={t("closedTitle")} text={t("closedText", { minutes: ACCESS_LINK_MINUTES })}>
        <Button asChild size="lg" className="mt-6 h-12 w-full text-base">
          <Link href="/conta">{t("requestAnother")}</Link>
        </Button>
      </MessagePage>
    );
  }
  const { access, actionErrors } = await getMessages();
  return (
    <MessagePage locale={locale} title={t("enterTitle")} text={t("enterText")}>
      <NextIntlClientProvider messages={{ access, actionErrors }}>
        <EnterForm action={enterAction.bind(null, token)} />
      </NextIntlClientProvider>
    </MessagePage>
  );
}
