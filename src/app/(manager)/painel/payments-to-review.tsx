import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { ConfirmAction } from "@/components/form/confirm-action";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import type { listPaymentsToReview } from "@/server/services/payments";
import { resolvePaymentAction } from "./actions";

type PaymentsToReviewProps = {
  payments: Awaited<ReturnType<typeof listPaymentsToReview>>;
  timeZone: string;
};

/** Money that arrived without giving a place in a group, or with a different amount. */
export async function PaymentsToReview({ payments, timeZone }: PaymentsToReviewProps) {
  if (payments.length === 0) return null;
  const [t, tReview, tStatus, tMethod, format, locale] = await Promise.all([
    getTranslations("manager"),
    getTranslations("review"),
    getTranslations("status"),
    getTranslations("labels.method"),
    getFormatter(),
    getLocale(),
  ]);

  return (
    <Card className="mt-6 border-red-300">
      <CardHeader>
        <h2 className="font-semibold">{t("reviewTitle", { count: payments.length })}</h2>
        <p className="text-sm text-muted-foreground">{t("reviewText")}</p>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {payments.map(({ id, student, groupName, amount, currency, method, paidAt, reviewReason, status }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="break-words">
                  <Link href={`/alunos/${student.id}`} className="font-medium underline-offset-4 hover:underline">
                    {student.status === "ANONYMISED" ? tStatus("student.ANONYMISED") : student.name}
                  </Link>{" "}
                  · {groupName}
                </p>
                <p className="text-sm">
                  {formatMoney(amount, currency, locale)} · {tMethod(method)}
                  {paidAt && ` · ${format.dateTime(paidAt, { dateStyle: "medium", timeZone })}`}
                  {status === "REFUNDED" && ` · ${tStatus("payment.REFUNDED")}`}
                </p>
                <p className="text-sm text-muted-foreground">{tReview(reviewReason, { country: "" })}</p>
              </div>
              <ConfirmAction
                action={resolvePaymentAction.bind(null, id)}
                label={t("reviewDone")}
                title={t("reviewDoneTitle")}
                text={t("reviewDoneText")}
              />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
