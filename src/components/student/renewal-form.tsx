"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Button } from "@/components/ui/button";
import type { FormState } from "@/lib/form-state";
import { PaymentChoice, type MethodOption } from "./payment-choice";

type RenewalFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  methods: [MethodOption, ...MethodOption[]];
};

export function RenewalForm({ action, methods }: RenewalFormProps) {
  const t = useTranslations();
  const { state, pending, form, dispatch, onSubmit } = useFormAction<FormState>(action, {});
  const [chosen, setChosen] = useState(methods[0]);
  return (
    <form ref={form} action={dispatch} onSubmit={onSubmit} noValidate className="grid gap-5">
      <FormError error={state.error} />
      {methods.length === 1 && <p className="text-sm text-muted-foreground">{chosen.note}</p>}
      <PaymentChoice
        options={methods}
        value={chosen}
        onChange={setChosen}
        phoneHelp={t("renew.payerPhoneHelp")}
        phoneError={state.fields?.payerPhone}
      />
      <Button type="submit" size="lg" className="h-12 text-base" disabled={pending}>
        {t(pending ? "join.submitting" : "join.submitAndPay")}
      </Button>
    </form>
  );
}
