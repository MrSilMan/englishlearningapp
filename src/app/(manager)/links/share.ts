import { getTranslations } from "next-intl/server";
import { getEnv } from "@/config/env";
import { localeForCountry, MARKETS } from "@/config/markets";
import { whatsappUrl } from "@/lib/whatsapp";
import type { NewLink } from "@/server/services/links";

export type SharedLink = { id: string; url: string; whatsappUrl: string };

/** Builds the full address and the WhatsApp message, in the student's language and time zone. */
export async function shareLink(link: NewLink, managerTimeZone: string): Promise<SharedLink> {
  const locale = localeForCountry(link.country);
  const t = await getTranslations({ locale, namespace: "links" });
  const url = new URL(`/join/${link.token}`, getEnv().APP_URL).href;
  const date = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: link.country ? MARKETS[link.country].timeZone : managerTimeZone,
  }).format(link.expiresAt);
  const message = t("message", {
    hasName: link.name ? "yes" : "no",
    name: link.name ?? "",
    group: link.groupName,
    url,
    date,
  });
  return { id: link.id, url, whatsappUrl: whatsappUrl(message, link.phone) };
}
