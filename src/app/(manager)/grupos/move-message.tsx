"use client";

import { useTranslations } from "next-intl";
import type { MoveState } from "./actions";

/** Always on the page, so screen readers announce the result when it appears. */
export function MoveMessage({ state, hint }: { state: MoveState; hint: string | null }) {
  const t = useTranslations();
  const { result, error } = state;

  function describe(): { text: string; isError: boolean } | null {
    if (hint) return { text: hint, isError: true };
    if (error) return { text: t(`actionErrors.${error}`), isError: true };
    if (!result) return null;
    if (result.ok) return { text: t("move.done", { count: result.moved }), isError: false };
    switch (result.reason) {
      case "full":
        return { text: t("move.notEnoughPlaces", { freePlaces: result.freePlaces }), isError: true };
      case "alreadyInTarget":
        return { text: t("move.alreadyInTarget", { names: result.names.join(", ") }), isError: true };
      default:
        return { text: t(`move.${result.reason}`), isError: true };
    }
  }

  const message = describe();
  return (
    <p role="status" className={message?.isError ? "text-sm text-destructive" : "text-sm font-medium text-emerald-800"}>
      {message?.text}
    </p>
  );
}
