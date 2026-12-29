import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/entrar/actions";
import { Button } from "@/components/ui/button";
import { requireManager } from "@/server/auth/session";
import { MainNav } from "./main-nav";

export default async function ManagerLayout({ children }: { children: ReactNode }) {
  await requireManager();
  const t = await getTranslations("manager");

  return (
    <NextIntlClientProvider>
      <div className="min-h-dvh bg-muted">
        <a
          href="#conteudo"
          className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:m-2 focus:rounded-md focus:bg-background focus:px-4 focus:py-2"
        >
          {t("skip")}
        </a>
        <header className="border-b bg-background">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-4">
            <Link href="/painel" className="py-3 font-semibold">
              NewFluent
            </Link>
            <MainNav className="order-last w-full sm:order-none sm:w-auto" />
            <form action={logoutAction} className="ml-auto">
              <Button type="submit" variant="ghost">
                {t("logout")}
              </Button>
            </form>
          </div>
        </header>
        <main id="conteudo" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-8 outline-none">
          {children}
        </main>
      </div>
    </NextIntlClientProvider>
  );
}
