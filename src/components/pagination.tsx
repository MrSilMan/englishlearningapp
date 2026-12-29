import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

type PaginationProps = { page: number; pages: number; href: (page: number) => string };

export function Pagination({ page, pages, href }: PaginationProps) {
  const t = useTranslations("pagination");
  if (pages <= 1) return null;
  return (
    <nav aria-label={t("label")} className="mt-4 flex items-center justify-between gap-4">
      <PageLink href={page > 1 ? href(page - 1) : null}>{t("previous")}</PageLink>
      <p className="text-sm text-muted-foreground">{t("page", { page, pages })}</p>
      <PageLink href={page < pages ? href(page + 1) : null}>{t("next")}</PageLink>
    </nav>
  );
}

function PageLink({ href, children }: { href: string | null; children: string }) {
  if (!href) return <span className="w-24" />;
  return (
    <Button asChild variant="outline">
      <Link href={href}>{children}</Link>
    </Button>
  );
}
