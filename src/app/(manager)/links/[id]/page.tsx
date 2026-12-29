import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { isCountryCode } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatMoney } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { getLink } from "@/server/services/links";
import { LinkActions } from "./link-actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("links");
  return { title: t("detailsTitle") };
}

export default async function LinkPage({ params }: PageProps<"/links/[id]">) {
  const manager = await requireManager();
  const { id } = await params;
  const [t, tReview, format, locale, link] = await Promise.all([
    getTranslations("links"),
    getTranslations("review"),
    getFormatter(),
    getLocale(),
    getLink(getDb(), id),
  ]);
  if (!link) notFound();

  const countries = countryNames(locale);
  const country = (code: string | null) => (isCountryCode(code) ? countries[code] : "—");
  const time = (value: Date | null) =>
    value ? format.dateTime(value, { dateStyle: "medium", timeStyle: "short", timeZone: manager.timeZone }) : "—";
  const { student } = link;

  return (
    <>
      <PageHeader
        title={student?.name ?? link.prefillName ?? t("detailsTitle")}
        badge={<StatusBadge kind="link" status={link.state} />}
        text={`${link.group.name} · ${link.plan.name}`}
      />
      <div className="grid gap-6">
        {link.reviewReason && (
          <Alert variant="destructive" role="note">
            <AlertDescription>{tReview(link.reviewReason, { country: country(link.confirmedCountry) })}</AlertDescription>
          </Alert>
        )}
        {link.state !== "PAID" && (
          <LinkActions id={id} canRevoke={link.state === "PENDING" || link.state === "OPENED"} />
        )}
        <Section title={t("details")}>
          <Details
            items={[
              [t("group"), link.group.name],
              [t("plan"), link.plan.name],
              [
                t("price"),
                link.customAmount !== null && link.customCurrency !== null
                  ? formatMoney(link.customAmount, link.customCurrency, locale)
                  : t("planPrice"),
              ],
              [t("name"), link.prefillName ?? "—"],
              [t("phone"), link.prefillPhone ? formatPhone(link.prefillPhone) : "—"],
              [t("country"), link.prefillCountry ? country(link.prefillCountry) : t("countryUnknown")],
              [t("created"), time(link.createdAt)],
              [t("opened"), time(link.openedAt)],
              [t("expires"), time(link.expiresAt)],
            ]}
          />
        </Section>
        <Section title={t("confirmed")}>
          {link.confirmedAt ? (
            <div className="grid gap-4">
              {link.hasNewDetails && (
                <p className="rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900">{t("newDetails")}</p>
              )}
              <Details
                items={[
                  [t("name"), link.confirmedName ?? "—"],
                  [t("email"), link.confirmedEmail ?? "—"],
                  [t("country"), country(link.confirmedCountry)],
                  [t("phone"), student?.phone ? formatPhone(student.phone) : "—"],
                  [t("confirmedAt"), time(link.confirmedAt)],
                ]}
              />
              {student && (
                <Button asChild variant="outline" className="justify-self-start">
                  <Link href={`/alunos/${student.id}`}>{t("openStudent")}</Link>
                </Button>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground">{t("notConfirmed")}</p>
          )}
        </Section>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <h2 className="font-semibold">{title}</h2>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Details({ items }: { items: [label: string, value: string][] }) {
  return (
    <dl className="grid gap-4 sm:grid-cols-3">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
