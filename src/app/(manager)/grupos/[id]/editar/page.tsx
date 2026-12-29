import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { getGroup } from "@/server/services/groups";
import { saveGroupAction } from "../../actions";
import { GroupForm } from "../../group-form";
import { groupFormOptions } from "../../options";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("groups");
  return { title: t("editTitle") };
}

export default async function EditGroupPage({ params }: PageProps<"/grupos/[id]/editar">) {
  await requireManager();
  const { id } = await params;
  const [t, options, group] = await Promise.all([
    getTranslations("groups"),
    groupFormOptions(),
    getGroup(getDb(), id),
  ]);
  if (!group) notFound();
  const { name, description, level, teacherName, timeZone, schedule, capacity, whatsappInviteUrl } = group;

  return (
    <>
      <PageHeader title={t("editTitle")} text={name} />
      <GroupForm
        {...options}
        action={saveGroupAction.bind(null, id)}
        cancelHref={`/grupos/${id}`}
        group={{ name, description, level, teacherName, timeZone, schedule, capacity, whatsappInviteUrl }}
      />
    </>
  );
}
