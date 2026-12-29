import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { COUNTRY_CODES } from "@/config/markets";
import { countryNames } from "@/lib/country-names";
import { formatPhone } from "@/lib/phone";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { getStudent } from "@/server/services/students";
import { updateStudentAction } from "../../actions";
import { StudentForm } from "./student-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("students");
  return { title: t("editTitle") };
}

export default async function EditStudentPage({ params }: PageProps<"/alunos/[id]/editar">) {
  await requireManager();
  const { id } = await params;
  const [t, locale, student] = await Promise.all([
    getTranslations("students"),
    getLocale(),
    getStudent(getDb(), id),
  ]);
  if (!student || student.status === "ANONYMISED") notFound();
  const countries = countryNames(locale);

  return (
    <>
      <PageHeader title={t("editTitle")} text={student.name} />
      <StudentForm
        action={updateStudentAction.bind(null, id)}
        cancelHref={`/alunos/${id}`}
        countries={COUNTRY_CODES.map((code) => ({ value: code, label: countries[code] }))}
        student={{
          name: student.name,
          phone: student.phone ? formatPhone(student.phone) : "",
          email: student.email ?? "",
          country: student.country,
        }}
      />
    </>
  );
}
