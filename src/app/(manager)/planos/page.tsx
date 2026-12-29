import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { isCountryCode } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatMoney } from "@/lib/money";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listPlans } from "@/server/services/plans";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("plans");
  return { title: t("title") };
}

export default async function PlansPage() {
  await requireManager();
  const [t, format, locale, plans] = await Promise.all([getTranslations(), getFormatter(), getLocale(), listPlans(getDb())]);
  const countries = countryNames(locale);

  return (
    <>
      <PageHeader
        title={t("plans.title")}
        actions={
          <Button asChild>
            <Link href="/planos/novo">{t("plans.new")}</Link>
          </Button>
        }
      />
      {plans.length === 0 ? (
        <EmptyState>{t("plans.empty")}</EmptyState>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {plans.map((plan) => (
            <li key={plan.id}>
              <Card className="h-full">
                <CardContent className="grid gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-semibold break-words">{plan.name}</h2>
                      <p className="text-sm text-muted-foreground">{t(`labels.interval.${plan.interval}`)}</p>
                    </div>
                    <StatusBadge kind="plan" status={plan.active ? "ACTIVE" : "INACTIVE"} />
                  </div>
                  <dl className="grid gap-1 text-sm">
                    {plan.prices.map(({ country, currency, amount }) => (
                      <div key={country ?? "default"} className="flex justify-between gap-4">
                        <dt>{isCountryCode(country) ? countries[country] : t("plans.defaultPrice")}</dt>
                        <dd className="font-medium tabular-nums">{formatMoney(amount, currency, locale)}</dd>
                      </div>
                    ))}
                  </dl>
                  {plan.countriesWithoutPrice.length > 0 && (
                    <p className="rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900">
                      {t("plans.missing", {
                        countries: format.list(plan.countriesWithoutPrice.map((code) => countries[code])),
                      })}
                    </p>
                  )}
                  <Button asChild variant="outline" size="sm" className="justify-self-start">
                    <Link href={`/planos/${plan.id}/editar`} aria-label={`${t("form.edit")}: ${plan.name}`}>
                      {t("form.edit")}
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
