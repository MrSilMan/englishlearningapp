import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function ManagerNotFound() {
  const t = useTranslations("manager");
  return (
    <div className="grid justify-items-start gap-4">
      <h1 className="text-2xl font-semibold">{t("notFoundTitle")}</h1>
      <p className="text-muted-foreground">{t("notFoundText")}</p>
      <Button asChild variant="outline">
        <Link href="/painel">{t("backToDashboard")}</Link>
      </Button>
    </div>
  );
}
