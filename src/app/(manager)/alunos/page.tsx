import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { COUNTRY_CODES, isCountryCode } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatPhone } from "@/lib/phone";
import { STUDENT_STATES } from "@/lib/student-state";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listGroupOptions } from "@/server/services/groups";
import { listStudents } from "@/server/services/students";
import { pageHref, readFilters } from "./filters";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("students");
  return { title: t("title") };
}

export default async function StudentsPage({ searchParams }: PageProps<"/alunos">) {
  await requireManager();
  const { filters, page: requestedPage } = readFilters(await searchParams);
  const db = getDb();
  const [t, tStatus, locale, groups, { students, total, page, pages }] = await Promise.all([
    getTranslations("students"),
    getTranslations("status.student"),
    getLocale(),
    listGroupOptions(db),
    listStudents(db, filters, requestedPage),
  ]);
  const countries = countryNames(locale);
  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <>
      <PageHeader title={t("title")} text={t("count", { count: total })} />
      {/* The key resets the fields when the filters change, for example after "Limpar filtros". */}
      <Form key={pageHref(filters, 1)} action="/alunos" role="search" className="mb-4 flex flex-wrap items-end gap-3">
        <div className="grid w-full gap-2 sm:w-64">
          <Label htmlFor="q">{t("search")}</Label>
          <Input id="q" name="q" type="search" placeholder={t("searchHelp")} defaultValue={filters.search} className="bg-background" />
        </div>
        <Filter name="grupo" label={t("group")} all={t("all")} value={filters.groupId}>
          {groups.map(({ id, name }) => (
            <NativeSelectOption key={id} value={id}>
              {name}
            </NativeSelectOption>
          ))}
        </Filter>
        <Filter name="pais" label={t("country")} all={t("all")} value={filters.country}>
          {COUNTRY_CODES.map((code) => (
            <NativeSelectOption key={code} value={code}>
              {countries[code]}
            </NativeSelectOption>
          ))}
        </Filter>
        <Filter name="estado" label={t("state")} all={t("all")} value={filters.state}>
          {STUDENT_STATES.map((state) => (
            <NativeSelectOption key={state} value={state}>
              {tStatus(state)}
            </NativeSelectOption>
          ))}
        </Filter>
        <Button type="submit">{t("apply")}</Button>
        {hasFilters && (
          <Button asChild variant="ghost">
            <Link href="/alunos">{t("clear")}</Link>
          </Button>
        )}
      </Form>

      {students.length === 0 ? (
        <EmptyState>{hasFilters ? t("emptyFiltered") : t("empty")}</EmptyState>
      ) : (
        <Card className="py-2">
          <CardContent className="px-2 sm:px-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("name")}</TableHead>
                  <TableHead>{t("state")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("group")}</TableHead>
                  <TableHead className="hidden md:table-cell">{t("phone")}</TableHead>
                  <TableHead className="hidden md:table-cell">{t("country")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {students.map((student) => (
                  <TableRow key={student.id}>
                    <TableCell className="py-3 whitespace-normal">
                      <Link href={`/alunos/${student.id}`} className="font-medium underline-offset-4 hover:underline">
                        {student.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <StatusBadge kind="student" status={student.state} />
                    </TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">
                      {student.groups.map(({ name }) => name).join(", ") || "—"}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {student.phone ? formatPhone(student.phone) : "—"}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {isCountryCode(student.country) ? countries[student.country] : student.country}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {pages > 1 && (
        <nav aria-label={t("pagination")} className="mt-4 flex items-center justify-between gap-4">
          <PageLink href={page > 1 ? pageHref(filters, page - 1) : null}>{t("previous")}</PageLink>
          <p className="text-sm text-muted-foreground">{t("page", { page, pages })}</p>
          <PageLink href={page < pages ? pageHref(filters, page + 1) : null}>{t("next")}</PageLink>
        </nav>
      )}
    </>
  );
}

type FilterProps = { name: string; label: string; all: string; value: string | undefined; children: ReactNode };

function Filter({ name, label, all, value, children }: FilterProps) {
  return (
    <div className="grid min-w-0 flex-1 basis-36 gap-2 sm:max-w-44">
      <Label htmlFor={name}>{label}</Label>
      <NativeSelect id={name} name={name} defaultValue={value ?? ""} className="bg-background">
        <NativeSelectOption value="">{all}</NativeSelectOption>
        {children}
      </NativeSelect>
    </div>
  );
}

function PageLink({ href, children }: { href: string | null; children: string }) {
  if (!href) return <span className="w-24" />;
  return (
    <Button asChild variant="outline">
      <Link href={href}>{children}</Link>
    </Button>
  );
}
