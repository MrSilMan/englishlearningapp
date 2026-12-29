import { getTranslations } from "next-intl/server";
import { Card, CardContent } from "@/components/ui/card";
import type { Locale } from "@/config/markets";
import { formatMoney } from "@/lib/money";
import type { RenewalOffer } from "@/server/services/renewals";

/** What the student is about to pay for. It names no one: whoever has the link can see it. */
export async function RenewalSummary({ offer, locale }: { offer: RenewalOffer; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "renew" });
  const tInterval = await getTranslations({ locale, namespace: "labels.perInterval" });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: offer.timeZone });
  const rows = [
    { label: t("group"), value: offer.groupName },
    { label: t("plan"), value: offer.planName },
    { label: t("price"), value: `${formatMoney(offer.amount, offer.currency, locale)} ${tInterval(offer.interval)}` },
    { label: t("due"), value: date.format(offer.dueAt) },
    { label: t("paidUntil"), value: date.format(offer.paidUntil) },
  ];
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t("heading")}</h1>
      <Card className="mb-6">
        <CardContent>
          <dl className="grid gap-3">
            {rows.map(({ label, value }) => (
              <div key={label}>
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </>
  );
}
