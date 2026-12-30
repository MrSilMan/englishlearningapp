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
import { NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkStatus } from "@/generated/prisma/enums";
import { formatMoney } from "@/lib/money";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listLinks, type LinkFilter } from "@/server/services/links";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("links");
  return { title: t("title") };
}

const STATES: LinkFilter[] = ["UNPAID", ...Object.values(LinkStatus)];

export default async function LinksPage({ searchParams }: PageProps<"/links">) {
  const manager = await requireManager();
  const { estado, pagina } = await searchParams;
  const state = STATES.find((item) => item === estado);
  const requestedPage = Number(pagina);
  const [t, tStatus, format, locale, { links, total, page, pages }] = await Promise.all([
    getTranslations("links"),
    getTranslations("status.link"),
    getFormatter(),
    getLocale(),
    listLinks(getDb(), { state }, Number.isSafeInteger(requestedPage) ? requestedPage : 1),
  ]);
  const date = (value: Date) => format.dateTime(value, { dateStyle: "medium", timeZone: manager.timeZone });
  const pageHref = (target: number) => `/links?${new URLSearchParams({ ...(state && { estado: state }), pagina: String(target) })}`;

  return (
    <>
      <PageHeader
        title={t("title")}
        text={t("count", { count: total })}
        actions={
          <Button asChild>
            <Link href="/links/novo">{t("new")}</Link>
          </Button>
        }
      />
      <Form key={state} action="/links" className="mb-4 flex flex-wrap items-end gap-3">
        <FilterSelect name="estado" label={t("state")} all={t("all")} value={state}>
          {STATES.map((item) => (
            <NativeSelectOption key={item} value={item}>
              {item === "UNPAID" ? t("unpaid") : tStatus(item)}
            </NativeSelectOption>
          ))}
        </FilterSelect>
        <Button type="submit" variant="outline">
          {t("apply")}
        </Button>
      </Form>
      {links.length === 0 ? (
        <EmptyState>{state ? t("emptyFiltered") : t("empty")}</EmptyState>
      ) : (
        <Card className="py-2">
          <CardContent className="px-2 sm:px-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("student")}</TableHead>
                  <TableHead>{t("state")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("group")}</TableHead>
                  <TableHead className="hidden md:table-cell">{t("price")}</TableHead>
                  <TableHead className="hidden md:table-cell">{t("created")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("expires")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {links.map((link) => (
                  <TableRow key={link.id}>
                    <TableCell className="py-3 whitespace-normal">
                      <Link href={`/links/${link.id}`} className="font-medium underline-offset-4 hover:underline">
                        {link.student?.name ?? link.prefillName ?? t("unnamed")}
                      </Link>
                      <span className="block text-muted-foreground sm:hidden">{link.group.name}</span>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="flex flex-wrap gap-1">
                        <StatusBadge kind="link" status={link.state} />
                        {link.reviewReason && <Badge variant="destructive">{t("needsReview")}</Badge>}
                      </span>
                    </TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">{link.group.name}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      {link.customAmount !== null && link.customCurrency !== null
                        ? formatMoney(link.customAmount, link.customCurrency, locale)
                        : t("planPrice")}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{date(link.createdAt)}</TableCell>
                    <TableCell className="hidden sm:table-cell">{date(link.expiresAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <Pagination page={page} pages={pages} href={pageHref} />
    </>
  );
}
