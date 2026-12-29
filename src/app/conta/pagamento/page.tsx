import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CheckoutStatusPage } from "@/components/student/checkout-status";
import { requireStudent } from "@/server/auth/student-session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("checkout");
  return { title: t("title") };
}

export default async function AccountPaymentPage({ searchParams }: PageProps<"/conta/pagamento">) {
  const student = await requireStudent();
  const { sessao } = await searchParams;
  return <CheckoutStatusPage link={{ type: "RENEWAL", studentId: student.id }} reference={sessao} retryHref="/conta" />;
}
