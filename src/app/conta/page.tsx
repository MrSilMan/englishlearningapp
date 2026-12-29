import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { MessagePage } from "@/components/student/message-page";
import { Shell } from "@/components/student/shell";
import { getEnv } from "@/config/env";
import { getStudent } from "@/server/auth/student-session";
import { canSendEmail } from "@/server/email/availability";
import { ACCESS_LINK_MINUTES } from "@/server/services/student-access";
import { AccessForm } from "./access-form";
import { Account } from "./account";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("access");
  return { title: t("title") };
}

/** The student's own page or, before signing in, the form that sends the link to it. */
export default async function AccountPage() {
  const student = await getStudent();
  if (student) return <Account student={student} />;

  const locale = await getLocale();
  const t = await getTranslations("access");
  if (!canSendEmail(getEnv())) return <MessagePage locale={locale} title={t("title")} text={t("unavailableText")} />;
  const { access, form, fieldErrors, actionErrors } = await getMessages();
  return (
    <Shell locale={locale}>
      <NextIntlClientProvider messages={{ access, form, fieldErrors, actionErrors }}>
        <AccessForm minutes={ACCESS_LINK_MINUTES} />
      </NextIntlClientProvider>
    </Shell>
  );
}
