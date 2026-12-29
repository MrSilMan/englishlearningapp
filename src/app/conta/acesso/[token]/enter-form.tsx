"use client";

import { useTranslations } from "next-intl";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Button } from "@/components/ui/button";
import type { FormState } from "@/lib/form-state";

export function EnterForm({ action }: { action: () => Promise<FormState> }) {
  const t = useTranslations("access");
  const { state, pending, form, dispatch, onSubmit } = useFormAction<FormState>(action, {});
  return (
    <form ref={form} action={dispatch} onSubmit={onSubmit} className="mt-6 grid gap-4">
      <FormError error={state.error} />
      <Button type="submit" size="lg" className="h-12 text-base" disabled={pending}>
        {t(pending ? "entering" : "enter")}
      </Button>
    </form>
  );
}
