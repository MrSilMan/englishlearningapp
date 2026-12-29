import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CheckoutStatusPage } from "@/components/student/checkout-status";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("checkout");
  return { title: t("title") };
}

/** The reference is enough: the manager may have replaced the link after the student paid. */
export default async function RenewalPaymentPage({ params, searchParams }: PageProps<"/renovar/[token]/pagamento">) {
  const [{ token }, { sessao }] = await Promise.all([params, searchParams]);
  return <CheckoutStatusPage link={{ type: "RENEWAL" }} reference={sessao} retryHref={`/renovar/${encodeURIComponent(token)}`} />;
}
