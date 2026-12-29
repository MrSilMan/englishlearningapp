import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { listGroups } from "@/server/services/groups";
import { getScheduleFormatter } from "./options";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("groups");
  return { title: t("title") };
}

export default async function GroupsPage({ searchParams }: PageProps<"/grupos">) {
  await requireManager();
  const archived = (await searchParams).estado === "arquivados";
  const [t, groups, formatSchedule] = await Promise.all([
    getTranslations("groups"),
    listGroups(getDb(), { archived }),
    getScheduleFormatter(),
  ]);
  const tabs = [
    { href: "/grupos", label: t("open"), isCurrent: !archived },
    { href: "/grupos?estado=arquivados", label: t("archived"), isCurrent: archived },
  ];

  return (
    <>
      <PageHeader
        title={t("title")}
        actions={
          <Button asChild>
            <Link href="/grupos/novo">{t("new")}</Link>
          </Button>
        }
      />
      <nav aria-label={t("filter")} className="mb-4 flex gap-2">
        {tabs.map(({ href, label, isCurrent }) => (
          <Button key={href} asChild size="sm" variant={isCurrent ? "outline" : "ghost"}>
            <Link href={href} aria-current={isCurrent ? "page" : undefined}>
              {label}
            </Link>
          </Button>
        ))}
      </nav>
      {groups.length === 0 ? (
        <EmptyState>{archived ? t("emptyArchived") : t("emptyOpen")}</EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map((group) => {
            const isFull = group.capacity !== null && group.memberCount >= group.capacity;
            return (
              <li key={group.id}>
                <Card className="relative h-full transition-shadow hover:shadow-md has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring">
                  <CardContent className="grid gap-2">
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="min-w-0 font-semibold break-words">
                        {/* The whole card is clickable, but screen readers get one link with the group's name. */}
                        <Link href={`/grupos/${group.id}`} className="outline-none after:absolute after:inset-0">
                          {group.name}
                        </Link>
                      </h2>
                      <Badge variant="secondary">{group.level}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">{group.teacherName}</p>
                    <p className="text-sm whitespace-pre-line text-muted-foreground">{formatSchedule(group.schedule)}</p>
                    <p className="text-sm font-medium">
                      {group.capacity === null
                        ? t("membersUnlimited", { count: group.memberCount })
                        : t("membersLimited", { count: group.memberCount, capacity: group.capacity })}
                      {isFull && ` · ${t("full")}`}
                    </p>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
