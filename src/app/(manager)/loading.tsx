import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  const t = useTranslations("manager");
  return (
    <div role="status" className="grid gap-6">
      <span className="sr-only">{t("loading")}</span>
      <Skeleton className="h-8 w-48 bg-border" />
      <Skeleton className="h-24 bg-border" />
      <Skeleton className="h-64 bg-border" />
    </div>
  );
}
