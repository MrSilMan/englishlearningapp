import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { ConfirmAction } from "@/components/form/confirm-action";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isCountryCode } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatMoney } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listGroupOptions } from "@/server/services/groups";
import { getStudent } from "@/server/services/students";
import { MoveForm } from "../../grupos/move-form";
import { anonymiseStudentAction, deactivateStudentAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("students");
  return { title: t("title") };
}

export default async function StudentPage({ params }: PageProps<"/alunos/[id]">) {
  const manager = await requireManager();
  const { id } = await params;
  const db = getDb();
  const [t, format, locale, student, openGroups] = await Promise.all([
    getTranslations(),
    getFormatter(),
    getLocale(),
    getStudent(db, id),
    listGroupOptions(db),
  ]);
  if (!student) notFound();

  const date = (value: Date | null) =>
    value ? format.dateTime(value, { dateStyle: "medium", timeZone: manager.timeZone }) : "—";
  const isAnonymised = student.status === "ANONYMISED";
  const canDeactivate = student.status === "ACTIVE" || student.status === "PENDING";
  const currentGroupIds = new Set(student.groups.map((group) => group.id));
  const targets = openGroups.filter((group) => !currentGroupIds.has(group.id));
  const details = [
    { label: t("students.phone"), value: student.phone ? formatPhone(student.phone) : "—" },
    { label: t("students.email"), value: student.email ?? "—" },
    {
      label: t("students.country"),
      value: isCountryCode(student.country) ? countryNames(locale)[student.country] : student.country,
    },
    { label: t("students.since"), value: date(student.createdAt) },
  ];

  return (
    <>
      <PageHeader
        title={isAnonymised ? t("status.student.ANONYMISED") : student.name}
        badge={!isAnonymised && <StatusBadge kind="student" status={student.state} />}
        text={isAnonymised && t("students.anonymisedNote")}
        actions={
          !isAnonymised && (
            <>
              <Button asChild variant="outline">
                <Link href={`/alunos/${id}/editar`}>{t("form.edit")}</Link>
              </Button>
              <Button asChild variant="outline">
                {/* A plain link: it downloads a file, so Next.js must not load it as a page. */}
                <a href={`/alunos/${id}/exportar`} download>
                  {t("students.export")}
                </a>
              </Button>
              {!canDeactivate && (
                <Button asChild variant="outline">
                  <Link href={`/links/novo?aluno=${id}`}>{t("links.new")}</Link>
                </Button>
              )}
              {canDeactivate ? (
                <ConfirmAction
                  key="deactivate"
                  action={deactivateStudentAction.bind(null, id)}
                  label={t("students.deactivate")}
                  title={t("students.deactivateTitle")}
                  text={t("students.deactivateText")}
                  destructive
                />
              ) : (
                <ConfirmAction
                  key="anonymise"
                  action={anonymiseStudentAction.bind(null, id)}
                  label={t("students.anonymise")}
                  title={t("students.anonymiseTitle")}
                  text={t("students.anonymiseText")}
                  destructive
                />
              )}
            </>
          )
        }
      />
      <div className="grid gap-6">
        <Section title={t("students.details")}>
          <dl className="grid gap-4 sm:grid-cols-2">
            {details.map(({ label, value }) => (
              <div key={label} className="min-w-0">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section title={t("students.groups")}>
          {student.groups.length === 0 ? (
            <p className="text-muted-foreground">{t("students.noGroups")}</p>
          ) : (
            <ul className="grid gap-6">
              {student.groups.map((group) => (
                <li key={group.id}>
                  <MoveForm sourceGroupId={group.id} targets={targets} submitLabel={t("move.submit")}>
                    <input type="hidden" name="studentIds" value={id} />
                    <Link href={`/grupos/${group.id}`} className="font-medium underline-offset-4 hover:underline">
                      {group.name}
                    </Link>
                  </MoveForm>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={t("students.subscriptions")}>
          {student.subscriptions.length === 0 ? (
            <p className="text-muted-foreground">{t("students.noSubscriptions")}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("students.plan")}</TableHead>
                  <TableHead>{t("students.state")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("students.amount")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("students.renewal")}</TableHead>
                  <TableHead className="whitespace-normal">{t("students.due")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {student.subscriptions.map((subscription) => {
                  const isLive = subscription.status === "ACTIVE" || subscription.status === "PAST_DUE";
                  const amount = formatMoney(subscription.amount, subscription.currency, locale);
                  const renewal = t(`labels.renewal.${subscription.renewalMode}`);
                  return (
                    <TableRow key={subscription.id}>
                      <TableCell className="whitespace-normal">
                        {subscription.plan.name}
                        <PhoneOnly>
                          {amount} · {renewal}
                        </PhoneOnly>
                      </TableCell>
                      <TableCell>
                        <StatusBadge kind="subscription" status={subscription.status} />
                      </TableCell>
                      <TableCell className="hidden tabular-nums sm:table-cell">{amount}</TableCell>
                      <TableCell className="hidden sm:table-cell">{renewal}</TableCell>
                      <TableCell className="whitespace-normal">
                        {date(isLive ? subscription.currentPeriodEnd : null)}
                        {isLive && subscription.cancelAtPeriodEnd && (
                          <span className="block text-muted-foreground">{t("students.endsThen")}</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title={t("students.payments")}>
          {student.payments.length === 0 ? (
            <p className="text-muted-foreground">{t("students.noPayments")}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("students.date")}</TableHead>
                  <TableHead>{t("students.amount")}</TableHead>
                  <TableHead>{t("students.state")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("students.method")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("students.plan")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {student.payments.map((payment) => (
                  <TableRow key={payment.id}>
                    <TableCell className="whitespace-normal">
                      {date(payment.paidAt ?? payment.createdAt)}
                      <PhoneOnly>{t(`labels.method.${payment.method}`)}</PhoneOnly>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatMoney(payment.amount, payment.currency, locale)}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="flex flex-wrap gap-1">
                        <StatusBadge kind="payment" status={payment.status} />
                        {payment.reviewReason && !payment.reviewedAt && (
                          <Badge variant="destructive">{t("links.needsReview")}</Badge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{t(`labels.method.${payment.method}`)}</TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">{payment.planName}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>
    </>
  );
}

/** Shows details from columns that do not fit on a phone. */
function PhoneOnly({ children }: { children: ReactNode }) {
  return <span className="block text-muted-foreground sm:hidden">{children}</span>;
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
