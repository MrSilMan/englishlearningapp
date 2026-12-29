import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { ConfirmAction } from "@/components/form/confirm-action";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { COUNTRY_CODES, MARKETS } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatPhone } from "@/lib/phone";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { getGroup, listGroupOptions } from "@/server/services/groups";
import { setGroupArchivedAction } from "../actions";
import { getScheduleFormatter } from "../options";
import { Members } from "./members";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("groups");
  return { title: t("title") };
}

export default async function GroupPage({ params }: PageProps<"/grupos/[id]">) {
  const manager = await requireManager();
  const { id } = await params;
  const db = getDb();
  const [t, tForm, tLinks, format, locale, formatSchedule, group, openGroups] = await Promise.all([
    getTranslations("groups"),
    getTranslations("form"),
    getTranslations("links"),
    getFormatter(),
    getLocale(),
    getScheduleFormatter(),
    getGroup(db, id),
    listGroupOptions(db),
  ]);
  if (!group) notFound();

  const date = (value: Date) => format.dateTime(value, { dateStyle: "medium", timeZone: manager.timeZone });
  const country = COUNTRY_CODES.find((code) => MARKETS[code].timeZone === group.timeZone);
  const count = group.members.length;
  const details = [
    { label: t("teacher"), value: group.teacherName },
    { label: t("schedule"), value: formatSchedule(group.schedule) },
    { label: t("timeZone"), value: country ? countryNames(locale)[country] : group.timeZone },
    ...(group.whatsappInviteUrl ? [{ label: t("whatsapp"), value: group.whatsappInviteUrl }] : []),
    ...(group.description ? [{ label: t("description"), value: group.description }] : []),
  ];

  return (
    <>
      <PageHeader
        title={group.name}
        badge={<Badge variant="outline">{group.level}</Badge>}
        text={
          group.archivedAt
            ? t("archivedOn", { date: date(group.archivedAt) })
            : group.capacity === null
              ? t("membersUnlimited", { count })
              : t("membersLimited", { count, capacity: group.capacity })
        }
        actions={
          <>
            {!group.archivedAt && (
              <Button asChild>
                <Link href={`/links/novo?grupo=${id}`}>{tLinks("new")}</Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href={`/grupos/${id}/editar`}>{tForm("edit")}</Link>
            </Button>
            {group.archivedAt ? (
              <ConfirmAction
                key="restore"
                action={setGroupArchivedAction.bind(null, id, false)}
                label={t("restore")}
                title={t("restoreTitle")}
                text={t("restoreText")}
              />
            ) : (
              <ConfirmAction
                key="archive"
                action={setGroupArchivedAction.bind(null, id, true)}
                label={t("archive")}
                title={t("archiveTitle")}
                text={t("archiveText")}
              />
            )}
          </>
        }
      />
      <div className="grid gap-6">
        <Card>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              {details.map(({ label, value }) => (
                <div key={label} className="min-w-0">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="break-words whitespace-pre-line">{value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <h2 className="font-semibold">{t("members")}</h2>
          </CardHeader>
          <CardContent>
            {count === 0 ? (
              <p className="text-muted-foreground">{t("noMembers")}</p>
            ) : (
              <Members
                groupId={id}
                targets={openGroups.filter((option) => option.id !== id)}
                members={group.members.map(({ joinedAt, phone, ...member }) => ({
                  ...member,
                  phone: phone ? formatPhone(phone) : "—",
                  joined: date(joinedAt),
                }))}
              />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
