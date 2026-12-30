"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/painel", key: "dashboard" },
  { href: "/links", key: "links" },
  { href: "/alunos", key: "students" },
  { href: "/pagamentos", key: "payments" },
  { href: "/grupos", key: "groups" },
  { href: "/planos", key: "plans" },
] as const;

export function MainNav({ className }: { className?: string }) {
  const t = useTranslations("manager");
  const pathname = usePathname();
  return (
    <nav aria-label={t("menu")} className={cn("-mx-1.5 flex flex-wrap sm:mx-0 sm:gap-1", className)}>
      {LINKS.map(({ href, key }) => {
        const isCurrent = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={isCurrent ? "page" : undefined}
            className={cn(
              "border-b-2 border-transparent px-1.5 py-3 text-sm font-medium text-muted-foreground outline-none sm:px-3 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              isCurrent && "border-primary text-foreground",
            )}
          >
            {t(key)}
          </Link>
        );
      })}
    </nav>
  );
}
