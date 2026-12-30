import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/empty-state";
import { FilterSelect } from "@/components/filter-select";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CURRENCIES } from "@/config/markets";
import { formatMoney } from "@/lib/money";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listPayments, sumReceived } from "@/server/services/payment-reports";
import { PAYMENT_METHODS, PAYMENT_STATUSES, paymentsHref, readFilters } from "./filters";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("payments");
  return { title: t("title") };
}

export default async function PaymentsPage({ searchParams }: PageProps<"/pagamentos">) {
  const { timeZone } = await requireManager();
  const { filters, page: requestedPage } = readFilters(await searchParams);
  const db = getDb();
  const [t, tStatus, tMethod, format, locale, received, { payments, total, page, pages }] = await Promise.all([
    getTranslations("payments"),
    getTranslations("status"),
    getTranslations("labels.method"),
    getFormatter(),
    getLocale(),
    sumReceived(db, filters, timeZone),
    listPayments(db, filters, timeZone, requestedPage),
  ]);
  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <>
      <PageHeader
        title={t("title")}
        text={t("count", { count: total })}
        actions={
          total > 0 && (
            <Button asChild variant="outline">
              {/* A plain link: it downloads a file, so Next.js must not load it as a page. */}
              <a href={paymentsHref(filters, { path: "/pagamentos/exportar" })} download>
                {t("export")}
              </a>
            </Button>
          )
        }
      />
      {/* The key resets the fields when the filters change, for example after "Limpar filtros". */}
      <Form key={paymentsHref(filters)} action="/pagamentos" className="mb-4 flex flex-wrap items-end gap-3">
        <FilterSelect name="estado" label={t("state")} all={t("all")} value={filters.status}>
          {PAYMENT_STATUSES.map((status) => (
            <NativeSelectOption key={status} value={status}>
              {tStatus(`payment.${status}`)}
            </NativeSelectOption>
          ))}
        </FilterSelect>
        <FilterSelect name="metodo" label={t("method")} all={t("all")} value={filters.method}>
          {PAYMENT_METHODS.map((method) => (
            <NativeSelectOption key={method} value={method}>
              {tMethod(method)}
            </NativeSelectOption>
          ))}
        </FilterSelect>
        <FilterSelect name="moeda" label={t("currency")} all={t("allCurrencies")} value={filters.currency}>
          {CURRENCIES.map((currency) => (
            <NativeSelectOption key={currency} value={currency}>
              {currency}
            </NativeSelectOption>
          ))}
        </FilterSelect>
        <DateFilter name="de" label={t("from")} value={filters.from} />
        <DateFilter name="ate" label={t("to")} value={filters.to} />
        <Button type="submit">{t("apply")}</Button>
        {hasFilters && (
          <Button asChild variant="ghost">
            <Link href="/pagamentos">{t("clear")}</Link>
          </Button>
        )}
      </Form>

      {received.length > 0 && (
        <dl className="mb-4 flex flex-wrap gap-x-5">
          <dt className="text-muted-foreground">{t("received")}</dt>
          {received.map(({ currency, amount }) => (
            <dd key={currency} className="font-medium">
              {formatMoney(amount, currency, locale)}
            </dd>
          ))}
        </dl>
      )}

      {payments.length === 0 ? (
        <EmptyState>{hasFilters ? t("emptyFiltered") : t("empty")}</EmptyState>
      ) : (
        <Card className="py-2">
          <CardContent className="px-2 sm:px-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("student")}</TableHead>
                  <TableHead>{t("amount")}</TableHead>
                  <TableHead>{t("state")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("method")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("date")}</TableHead>
                  <TableHead className="hidden md:table-cell">{t("group")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map(({ id, student, amount, currency, status, method, needsReview, groupName, ...payment }) => {
                  const date = format.dateTime(payment.date, { dateStyle: "medium", timeZone });
                  return (
                    <TableRow key={id}>
                      <TableCell className="py-3 whitespace-normal">
                        <Link href={`/alunos/${student.id}`} className="font-medium underline-offset-4 hover:underline">
                          {student.status === "ANONYMISED" ? tStatus("student.ANONYMISED") : student.name}
                        </Link>
                        <span className="block text-muted-foreground sm:hidden">
                          {date} · {tMethod(method)}
                        </span>
                      </TableCell>
                      <TableCell className="tabular-nums">{formatMoney(amount, currency, locale)}</TableCell>
                      <TableCell className="whitespace-normal">
                        <span className="flex flex-wrap gap-1">
                          <StatusBadge kind="payment" status={status} />
                          {needsReview && <Badge variant="destructive">{t("needsReview")}</Badge>}
                        </span>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">{tMethod(method)}</TableCell>
                      <TableCell className="hidden sm:table-cell">{date}</TableCell>
                      <TableCell className="hidden whitespace-normal md:table-cell">{groupName}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Pagination page={page} pages={pages} href={(target) => paymentsHref(filters, { page: target })} />
    </>
  );
}

function DateFilter({ name, label, value }: { name: string; label: string; value: string | undefined }) {
  return (
    <div className="grid min-w-0 flex-1 basis-36 gap-2 sm:max-w-44">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} type="date" defaultValue={value} className="bg-background" />
    </div>
  );
}
