import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { requireManager } from "@/server/auth/session";
import { saveGroupAction } from "../actions";
import { GroupForm } from "../group-form";
import { groupFormOptions } from "../options";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("groups");
  return { title: t("new") };
}

export default async function NewGroupPage() {
  const manager = await requireManager();
  const [t, options] = await Promise.all([getTranslations("groups"), groupFormOptions()]);
  return (
    <>
      <PageHeader title={t("new")} />
      <GroupForm
        {...options}
        action={saveGroupAction.bind(null, null)}
        cancelHref="/grupos"
        group={{
          name: "",
          description: null,
          level: "A1",
          teacherName: "",
          timeZone: manager.timeZone,
          schedule: [],
          capacity: null,
          whatsappInviteUrl: null,
        }}
      />
    </>
  );
}
