import { getTranslations } from "next-intl/server";
import { getEnv } from "@/config/env";
import { localeForCountry } from "@/config/markets";
import { formatMoney } from "@/lib/money";
import { whatsappUrl } from "@/lib/whatsapp";
import type { RenewalToSend } from "@/server/services/renewals";

/** Builds the full address and the WhatsApp message, in the student's language and time zone. */
export async function shareRenewal({ token, phone, country, timeZone, dueAt, ...renewal }: RenewalToSend) {
  const locale = localeForCountry(country);
  const t = await getTranslations({ locale, namespace: "renewals" });
  const url = new URL(`/renovar/${token}`, getEnv().APP_URL).href;
  const message = t("message", {
    name: renewal.name,
    group: renewal.groupName,
    isOverdue: dueAt <= new Date() ? "yes" : "no",
    date: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone }).format(dueAt),
    amount: formatMoney(renewal.amount, renewal.currency, locale),
    url,
  });
  return { url, whatsappUrl: whatsappUrl(message, phone) };
}
