import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { getEnv } from "@/config/env";
import { isLocale, LOCALE_COOKIE, localeForCountry } from "@/config/markets";
import { formatMoney } from "@/lib/money";
import { getDb } from "@/server/db/client";
import { canSendEmail } from "@/server/email/availability";
import { getClientIp } from "@/server/rate-limit/client-ip";
import { allowJoinStatus } from "@/server/rate-limit/join";
import { getCheckoutStatus, type CheckoutStatus } from "@/server/services/checkout";
import { MessagePage } from "./message-page";
import { Shell } from "./shell";
import { WaitForPayment } from "./wait-for-payment";

type CheckoutStatusPageProps = {
  /** Which payments this page may show. */
  link: Parameters<typeof getCheckoutStatus>[1];
  /** From the address, so it can be anything. */
  reference: string | string[] | undefined;
  /** Where to choose another number or method. */
  retryHref: string;
};

/**
 * Where the student returns after the checkout. Opening this page proves nothing: it only shows what
 * the provider's verified message has already saved.
 */
export async function CheckoutStatusPage({ link, reference, retryHref }: CheckoutStatusPageProps) {
  if (typeof reference !== "string" || reference.length > 255) notFound();
  const savedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const ip = getClientIp(await headers(), getEnv().TRUSTED_PROXY_HOPS);
  // Too many checks: show "waiting" and look again later, instead of an error after paying.
  const status = (await allowJoinStatus(ip))
    ? await getCheckoutStatus(getDb(), link, reference)
    : { state: "waiting" as const, country: null, method: null };
  if (!status) notFound();

  const locale = isLocale(savedLocale) ? savedLocale : localeForCountry(status.country);
  const t = await getTranslations({ locale, namespace: "checkout" });

  switch (status.state) {
    case "waiting": {
      const approval = approvalInApp(status);
      const time = approval && new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: approval.timeZone });
      const pix = status.method === "PIX";
      return (
        <Shell locale={locale}>
          <WaitForPayment
            title={t(approval ? "approveTitle" : pix ? "waitingPixTitle" : "waitingTitle")}
            text={
              approval && time
                ? t("approveText", {
                    amount: formatMoney(approval.amount, approval.currency, locale),
                    time: time.format(approval.expiresAt),
                  })
                : t(pix ? "waitingPixText" : "waitingText")
            }
            slowText={t("waitingSlow")}
            slowAfterMs={approval ? 5 * 60_000 : 30_000}
          />
          {approval && (
            <Button asChild variant="outline" size="lg" className="mt-6 h-12 w-full text-base">
              <Link href={retryHref}>{t("changeMethod")}</Link>
            </Button>
          )}
        </Shell>
      );
    }
    case "review":
      return (
        <MessagePage
          locale={locale}
          title={t("reviewTitle")}
          text={t(status.type === "RENEWAL" ? "reviewRenewalText" : "reviewText")}
        />
      );
    case "notPaid": {
      const reason = status.reason ?? "notPaid";
      return (
        <MessagePage locale={locale} title={t(`${reason}Title`)} text={t(`${reason}Text`)}>
          <Button asChild size="lg" className="mt-6 h-12 w-full text-base">
            <Link href={retryHref}>{t("tryAgain")}</Link>
          </Button>
        </MessagePage>
      );
    }
    case "confirmed": {
      const { type, groupName, planName, whatsappInviteUrl, paidUntil, timeZone } = status;
      const isRenewal = type === "RENEWAL";
      const date = paidUntil && new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone }).format(paidUntil);
      return (
        <MessagePage
          locale={locale}
          title={t(isRenewal ? "renewedTitle" : "confirmedTitle")}
          text={t(isRenewal ? "renewedText" : "confirmedText", { group: groupName })}
        >
          {whatsappInviteUrl && (
            <>
              <Button asChild size="lg" className="mt-6 h-12 w-full text-base">
                <a href={whatsappInviteUrl}>{t("openWhatsapp")}</a>
              </Button>
              <p className="mt-2 text-sm text-muted-foreground">{t("whatsappHelp")}</p>
            </>
          )}
          {!whatsappInviteUrl && !isRenewal && <p className="mt-3">{t("noWhatsapp")}</p>}
          <div className="mt-6 grid gap-2 border-t pt-4 text-sm text-muted-foreground">
            {date && <p>{t("paidUntil", { plan: planName, date })}</p>}
            {canSendEmail(getEnv()) && (
              <p>
                {t("accountHelp")}{" "}
                <Link href="/conta" className="font-medium text-foreground underline underline-offset-4">
                  {t("openAccount")}
                </Link>
              </p>
            )}
          </div>
        </MessagePage>
      );
    }
  }
}

/** A payment that waits for the student to open an app, until the time to do it runs out. */
function approvalInApp(status: Extract<CheckoutStatus, { state: "waiting" }> | { method: null }) {
  if (status.method !== "MULTICAIXA_EXPRESS" || !status.expiresAt || status.expiresAt < new Date()) return null;
  return { ...status, expiresAt: status.expiresAt };
}
