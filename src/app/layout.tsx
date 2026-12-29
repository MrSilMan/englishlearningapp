import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("home");
  return {
    title: { default: "NewFluent", template: "%s · NewFluent" },
    description: t("description"),
    robots: { index: false, follow: false },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { error } = await getMessages();
  return (
    <html lang={await getLocale()}>
      <body>
        {/* Only what every page needs. Each area adds its own texts. */}
        <NextIntlClientProvider messages={{ error }}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
