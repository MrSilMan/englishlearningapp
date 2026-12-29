"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertTitle } from "@/components/ui/alert";
import type { ActionError } from "@/lib/form-state";

export function FormError({ error }: { error: ActionError | undefined }) {
  const t = useTranslations("actionErrors");
  if (!error) return null;
  return (
    <Alert variant="destructive" tabIndex={-1}>
      <AlertTitle className="line-clamp-none">{t(error)}</AlertTitle>
    </Alert>
  );
}
