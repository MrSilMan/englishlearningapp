import { getTranslations } from "next-intl/server";
import { toCsv } from "@/lib/csv";
import { amountToInput } from "@/lib/money";
import { calendarDate, wallClockTime } from "@/lib/time-zone";
import { requireManager } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { runWithRequestId } from "@/server/logging/request-context";
import { exportPayments } from "@/server/services/payment-reports";
import { readFilters } from "../filters";

/** Downloads the payments that match the filters as a CSV file. */
export async function GET(request: Request) {
  const { id: managerId, timeZone } = await requireManager();
  const { filters } = readFilters(Object.fromEntries(new URL(request.url).searchParams));
  return runWithRequestId(request.headers.get("x-request-id"), async () => {
    const t = await getTranslations();
    const payments = await exportPayments(getDb(), managerId, filters, timeZone);
    const time = (value: Date | null) => (value ? wallClockTime(value, timeZone).slice(0, 16).replace("T", " ") : "");
    const header = [
      t("payments.created"),
      t("payments.paid"),
      t("payments.student"),
      t("payments.group"),
      t("payments.plan"),
      t("payments.amount"),
      t("payments.currency"),
      t("payments.method"),
      t("payments.state"),
      t("payments.needsReview"),
      t("payments.reference"),
    ];
    const rows = payments.map((payment) => [
      time(payment.createdAt),
      time(payment.paidAt),
      payment.student.status === "ANONYMISED" ? t("status.student.ANONYMISED") : payment.student.name,
      payment.groupName,
      payment.planName,
      amountToInput(payment.amount, payment.currency),
      payment.currency,
      t(`labels.method.${payment.method}`),
      t(`status.payment.${payment.status}`),
      t(payment.needsReview ? "payments.yes" : "payments.no"),
      payment.providerPaymentId ?? "",
    ]);
    return new Response(toCsv([header, ...rows]), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="pagamentos-${calendarDate(new Date(), timeZone)}.csv"`,
        "cache-control": "no-store",
      },
    });
  });
}
