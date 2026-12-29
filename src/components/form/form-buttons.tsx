"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export function FormButtons({ pending, cancelHref }: { pending: boolean; cancelHref: string }) {
  const t = useTranslations("form");
  return (
    <div className="flex flex-wrap gap-3">
      <Button type="submit" disabled={pending}>
        {pending ? t("saving") : t("save")}
      </Button>
      <Button asChild variant="outline">
        <Link href={cancelHref}>{t("cancel")}</Link>
      </Button>
    </div>
  );
}
