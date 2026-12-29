import type { ReactNode } from "react";
import type { Locale } from "@/config/markets";
import { Shell } from "./shell";

type MessagePageProps = { locale: Locale; title: string; text: string; children?: ReactNode };

/** A page with one message, and sometimes what to do next. */
export function MessagePage({ locale, title, text, children }: MessagePageProps) {
  return (
    <Shell locale={locale}>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-3">{text}</p>
      {children}
    </Shell>
  );
}
