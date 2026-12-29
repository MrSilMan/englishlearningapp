"use client";

import { useTranslations } from "next-intl";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/form-state";

/** Opens the provider's page, where the student can use another card. */
export function PayOverdue({ action }: { action: () => Promise<ActionResult> }) {
  const t = useTranslations("account");
  const { state, pending, form, dispatch, onSubmit } = useFormAction<ActionResult>(action, {});
  return (
    <form ref={form} action={dispatch} onSubmit={onSubmit} className="grid gap-3">
      <FormError error={state.error} />
      <Button type="submit" size="lg" className="h-12 text-base" disabled={pending}>
        {t(pending ? "opening" : "payNow")}
      </Button>
    </form>
  );
}
