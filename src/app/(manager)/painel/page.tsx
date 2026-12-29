import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { getDashboardCounts } from "@/server/services/dashboard";
import { listPaymentsToReview } from "@/server/services/payments";
import { PaymentsToReview } from "./payments-to-review";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("manager");
  return { title: t("dashboard") };
}

export default async function DashboardPage() {
  const manager = await requireManager();
  const [t, format, counts, payments] = await Promise.all([
    getTranslations("manager"),
    getFormatter(),
    getDashboardCounts(getDb()),
    listPaymentsToReview(getDb()),
  ]);
  const cards = [
    { label: t("activeStudents"), value: counts.activeStudents },
    { label: t("openGroups"), value: counts.openGroups },
    { label: t("activePlans"), value: counts.activePlans },
  ];

  return (
    <>
      <h1 className="text-2xl font-semibold">{t("greeting", { name: manager.name })}</h1>
      <PaymentsToReview payments={payments} timeZone={manager.timeZone} />
      <dl className="mt-6 grid gap-4 sm:grid-cols-3">
        {cards.map((card) => (
          <Card key={card.label} className="gap-1 px-6">
            <dt className="text-sm text-muted-foreground">{card.label}</dt>
            <dd className="text-3xl font-semibold tabular-nums">{format.number(card.value)}</dd>
          </Card>
        ))}
      </dl>
    </>
  );
}
