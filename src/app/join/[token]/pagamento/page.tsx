import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CheckoutStatusPage } from "@/components/student/checkout-status";
import { readToken } from "@/server/links/token";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("checkout");
  return { title: t("title") };
}

export default async function JoinPaymentPage({ params, searchParams }: PageProps<"/join/[token]/pagamento">) {
  const [{ token }, { sessao }] = await Promise.all([params, searchParams]);
  const tokenHash = readToken(token);
  if (!tokenHash) notFound();
  return <CheckoutStatusPage link={{ tokenHash }} reference={sessao} retryHref={`/join/${token}`} />;
}
