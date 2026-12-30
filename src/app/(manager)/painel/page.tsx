import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { getDashboard } from "@/server/services/dashboard";
import { listPaymentsToReview } from "@/server/services/payments";
import { listRenewals } from "@/server/services/renewals";
import { Figures } from "./figures";
import { PaymentsToReview } from "./payments-to-review";
import { Renewals } from "./renewals";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("manager");
  return { title: t("dashboard") };
}

export default async function DashboardPage() {
  const { name, timeZone } = await requireManager();
  const db = getDb();
  const [t, figures, payments, renewals] = await Promise.all([
    getTranslations("manager"),
    getDashboard(db, timeZone),
    listPaymentsToReview(db),
    listRenewals(db),
  ]);

  return (
    <>
      <h1 className="text-2xl font-semibold">{t("greeting", { name })}</h1>
      <PaymentsToReview payments={payments} timeZone={timeZone} />
      <Figures figures={figures} renewals={renewals.length} timeZone={timeZone} />
      <Renewals renewals={renewals} timeZone={timeZone} />
    </>
  );
}
