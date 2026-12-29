import { getTranslations } from "next-intl/server";
import type { Locale } from "@/config/markets";
import type { PlanInterval } from "@/generated/prisma/enums";
import type { MethodOption as OfferedMethod } from "@/server/payments/registry";
import type { MethodOption } from "./payment-choice";

/** What the student should know before choosing each way to pay. */
export async function describeMethods(offered: OfferedMethod[], interval: PlanInterval, locale: Locale): Promise<MethodOption[]> {
  const t = await getTranslations({ locale, namespace: "payment" });
  const tMethod = await getTranslations({ locale, namespace: "labels.method" });
  return offered.map(({ support: { method, renewalMode, needsPhone, iof } }) => {
    const isAutomatic = renewalMode === "AUTOMATIC";
    const isPix = method === "PIX";
    return {
      method,
      label: isPix && isAutomatic ? t("pixAutomatic") : tMethod(method),
      needsPhone: needsPhone === true,
      note: [
        needsPhone && t("approveInApp"),
        t(`${isAutomatic ? (isPix ? "renewsPix" : "renews") : "paysOnce"}.${interval}`),
        iof && t(`iof.${iof}`),
      ]
        .filter(Boolean)
        .join(" "),
    };
  });
}
