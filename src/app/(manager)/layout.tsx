import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/entrar/actions";
import { Button } from "@/components/ui/button";
import { requireManager } from "@/server/auth/session";

export default async function ManagerLayout({ children }: { children: ReactNode }) {
  await requireManager();
  const t = await getTranslations("manager");

  return (
    <div className="min-h-dvh bg-muted">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <Link href="/painel" className="font-semibold">
            NewFluent
          </Link>
          <form action={logoutAction}>
            <Button type="submit" variant="ghost">
              {t("logout")}
            </Button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
    </div>
  );
}
