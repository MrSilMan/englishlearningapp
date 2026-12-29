"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

const EVERY_MS = 3000;
const SLOW_AFTER = 10;

/** Reloads the page's data until the payment is confirmed. It checks less often after half a minute. */
export function WaitForPayment() {
  const t = useTranslations("checkout");
  const router = useRouter();
  const [checks, setChecks] = useState(0);
  const isSlow = checks >= SLOW_AFTER;

  useEffect(() => {
    const timer = setTimeout(
      () => {
        router.refresh();
        setChecks((count) => count + 1);
      },
      isSlow ? EVERY_MS * 5 : EVERY_MS,
    );
    return () => clearTimeout(timer);
  }, [checks, isSlow, router]);

  return (
    <div role="status">
      <h1 className="text-2xl font-semibold">{t("waitingTitle")}</h1>
      <p className="mt-3">{t(isSlow ? "waitingSlow" : "waitingText")}</p>
    </div>
  );
}
