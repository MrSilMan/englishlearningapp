import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import type { getDashboard } from "@/server/services/dashboard";
import { paymentsHref } from "../pagamentos/filters";

type FiguresProps = {
  figures: Awaited<ReturnType<typeof getDashboard>>;
  renewals: number;
  timeZone: string;
};

/** Each figure opens the list it was counted from. */
export async function Figures({ figures, renewals, timeZone }: FiguresProps) {
  const [t, format, locale] = await Promise.all([getTranslations("manager"), getFormatter(), getLocale()]);
  const { activeStudents, overdueStudents, unpaidLinks, received, month } = figures;
  const counts = [
    { label: t("activeStudents"), value: activeStudents, href: "/alunos?estado=ACTIVE" },
    { label: t("overdueStudents"), value: overdueStudents, href: "/alunos?estado=PAST_DUE" },
    // The list is further down this page, and only when it has something.
    { label: t("renewals"), value: renewals, href: renewals > 0 ? "#renovacoes" : null },
    { label: t("unpaidLinks"), value: unpaidLinks, href: "/links?estado=UNPAID" },
  ];

  return (
    <>
      <dl className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {counts.map(({ label, value, href }) => (
          <Card key={label} className="relative justify-between gap-1 px-4 py-4 has-[a:hover]:border-primary sm:px-6">
            <dt className="text-sm text-muted-foreground">
              {href ? (
                <Link
                  href={href}
                  className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                >
                  {label}
                </Link>
              ) : (
                label
              )}
            </dt>
            <dd className="text-3xl font-semibold">{format.number(value)}</dd>
          </Card>
        ))}
      </dl>
      <Card className="mt-4 gap-3 px-4 py-4 sm:px-6">
        <div>
          <h2 className="font-semibold">{t("received", { month: format.dateTime(new Date(), { month: "long", timeZone }) })}</h2>
          <p className="text-sm text-muted-foreground">{t("receivedHelp")}</p>
        </div>
        {received.length === 0 ? (
          <p>{t("noneReceived")}</p>
        ) : (
          <ul className="flex flex-wrap gap-x-10 gap-y-3">
            {received.map(({ currency, amount, count }) => (
              <li key={currency}>
                <p className="text-2xl font-semibold">{formatMoney(amount, currency, locale)}</p>
                <Link
                  href={paymentsHref({ status: "SUCCEEDED", currency, ...month })}
                  className="text-sm underline underline-offset-4"
                >
                  {t("paymentCount", { count, currency })}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
