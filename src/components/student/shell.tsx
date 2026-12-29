import type { ReactNode } from "react";
import type { Locale } from "@/config/markets";

type ShellProps = {
  locale: Locale;
  /** Shown at the end of the top bar, for example to sign out. */
  action?: ReactNode;
  children: ReactNode;
};

/** The frame of every page students see. */
export function Shell({ locale, action, children }: ShellProps) {
  return (
    <div lang={locale} className="min-h-dvh bg-muted">
      <header className="border-b bg-background">
        <div className="mx-auto flex min-h-12 max-w-lg items-center justify-between gap-3 px-4 py-1">
          <p className="font-semibold">NewFluent</p>
          {action}
        </div>
      </header>
      <main className="mx-auto max-w-lg px-4 py-8">{children}</main>
    </div>
  );
}
