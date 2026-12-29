import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { COUNTRY_CODES } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatPhone } from "@/lib/phone";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listGroupOptions } from "@/server/services/groups";
import { defaultExpiry, LINK_CURRENCIES } from "@/server/services/links";
import { listPlans } from "@/server/services/plans";
import { getStudent } from "@/server/services/students";
import { NewLink } from "./link-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("links");
  return { title: t("new") };
}

/** Can be opened with ?grupo= or ?aluno= to fill in part of the form. */
export default async function NewLinkPage({ searchParams }: PageProps<"/links/novo">) {
  const manager = await requireManager();
  const { grupo, aluno } = await searchParams;
  const db = getDb();
  const [t, tInterval, locale, groups, allPlans, student] = await Promise.all([
    getTranslations("links"),
    getTranslations("labels.interval"),
    getLocale(),
    listGroupOptions(db),
    listPlans(db),
    typeof aluno === "string" ? getStudent(db, aluno) : null,
  ]);
  const countries = countryNames(locale);
  const plans = allPlans.filter((plan) => plan.active);
  const canSell = plans.length > 0 && groups.some(({ freePlaces }) => freePlaces !== 0);

  return (
    <>
      <PageHeader title={t("new")} />
      {canSell ? (
        <NewLink
          groups={groups.map(({ id, name, freePlaces }) => ({
            value: id,
            label: freePlaces === null ? name : t("groupOption", { name, count: freePlaces }),
            disabled: freePlaces === 0,
          }))}
          plans={plans.map(({ id, name, interval }) => ({ value: id, label: `${name} (${tInterval(interval)})` }))}
          countries={COUNTRY_CODES.map((code) => ({ value: code, label: countries[code] }))}
          currencies={LINK_CURRENCIES}
          defaults={{
            groupId: groups.find(({ id, freePlaces }) => id === grupo && freePlaces !== 0)?.id ?? "",
            planId: plans.length === 1 ? plans[0]!.id : "",
            name: student && student.status !== "ANONYMISED" ? student.name : "",
            phone: student?.phone ? formatPhone(student.phone) : "",
            country: student && student.status !== "ANONYMISED" ? student.country : "",
            expiresOn: defaultExpiry(manager.timeZone),
          }}
        />
      ) : (
        <EmptyState>{t("nothingToSell")}</EmptyState>
      )}
    </>
  );
}
