import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { requireManager } from "@/server/auth/session";
import { savePlanAction } from "../actions";
import { PlanForm } from "../plan-form";
import { priceFields } from "../price-fields";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("plans");
  return { title: t("new") };
}

export default async function NewPlanPage() {
  await requireManager();
  const [t, prices] = await Promise.all([getTranslations("plans"), priceFields([])]);
  return (
    <>
      <PageHeader title={t("new")} />
      <PlanForm
        action={savePlanAction.bind(null, null)}
        plan={{ name: "", interval: "MONTH", active: true, isIntervalLocked: false }}
        prices={prices}
        isNew
      />
    </>
  );
}
