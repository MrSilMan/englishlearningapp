import type { ReactNode } from "react";
import type { Locale } from "@/config/markets";

export function Shell({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <div lang={locale} className="min-h-dvh bg-muted">
      <header className="border-b bg-background">
        <p className="mx-auto max-w-lg px-4 py-3 font-semibold">NewFluent</p>
      </header>
      <main className="mx-auto max-w-lg px-4 py-8">{children}</main>
    </div>
  );
}
