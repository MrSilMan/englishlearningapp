import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { getPlan } from "@/server/services/plans";
import { savePlanAction } from "../../actions";
import { PlanForm } from "../../plan-form";
import { priceFields } from "../../price-fields";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("plans");
  return { title: t("editTitle") };
}

export default async function EditPlanPage({ params }: PageProps<"/planos/[id]/editar">) {
  await requireManager();
  const { id } = await params;
  const [t, plan] = await Promise.all([getTranslations("plans"), getPlan(getDb(), id)]);
  if (!plan) notFound();
  const { name, interval, active, isIntervalLocked } = plan;

  return (
    <>
      <PageHeader title={t("editTitle")} text={name} />
      <PlanForm
        action={savePlanAction.bind(null, id)}
        plan={{ name, interval, active, isIntervalLocked }}
        prices={await priceFields(plan.prices)}
        isNew={false}
      />
    </>
  );
}
