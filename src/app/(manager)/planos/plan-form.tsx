"use client";

import { useTranslations } from "next-intl";
import { Field } from "@/components/form/field";
import { FormButtons } from "@/components/form/form-buttons";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { PlanInterval } from "@/generated/prisma/enums";
import type { FormState } from "@/lib/form-state";

type PlanFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  plan: { name: string; interval: PlanInterval; active: boolean; isIntervalLocked: boolean };
  prices: { key: string; label: string; value: string }[];
  isNew: boolean;
};

export function PlanForm({ action, plan, prices, isNew }: PlanFormProps) {
  const t = useTranslations();
  const { state, pending, form, dispatch, onSubmit } = useFormAction<FormState>(action, {});
  const errors = state.fields ?? {};

  return (
    <form ref={form} action={dispatch} onSubmit={onSubmit} noValidate className="grid max-w-3xl gap-6">
      <FormError error={state.error} />
      <Card>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Field name="name" label={t("plans.name")} error={errors.name}>
            {(control) => <Input {...control} defaultValue={plan.name} maxLength={100} required />}
          </Field>
          <Field
            name="interval"
            label={t("plans.interval")}
            help={plan.isIntervalLocked ? t("plans.intervalLockedHelp") : undefined}
            error={errors.interval}
          >
            {(control) => (
              <>
                <NativeSelect {...control} defaultValue={plan.interval} disabled={plan.isIntervalLocked}>
                  {Object.values(PlanInterval).map((interval) => (
                    <NativeSelectOption key={interval} value={interval}>
                      {t(`labels.interval.${interval}`)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {/* Browsers do not send disabled fields. */}
                {plan.isIntervalLocked && <input type="hidden" name={control.name} value={plan.interval} />}
              </>
            )}
          </Field>
          <div className="grid gap-1 sm:col-span-2">
            <Label className="min-h-6">
              <input
                type="checkbox"
                name="active"
                defaultChecked={plan.active}
                aria-describedby="active-help"
                className="size-4 accent-primary"
              />
              {t("plans.active")}
            </Label>
            <p id="active-help" className="text-sm text-muted-foreground">
              {t("plans.activeHelp")}
            </p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <fieldset aria-describedby="prices-help" className="grid gap-5">
            <legend className="font-semibold">{t("plans.prices")}</legend>
            <p id="prices-help" className="mt-1 text-sm text-muted-foreground">
              {t("plans.pricesHelp")} {!isNew && t("plans.keepPrice")}
            </p>
            <div className="grid gap-5 sm:grid-cols-2">
              {prices.map(({ key, label, value }) => (
                <Field key={key} name={`prices.${key}`} label={label} error={errors[`prices.${key}`]}>
                  {(control) => <Input {...control} inputMode="decimal" defaultValue={value} autoComplete="off" />}
                </Field>
              ))}
            </div>
          </fieldset>
        </CardContent>
      </Card>
      <FormButtons pending={pending} cancelHref="/planos" />
    </form>
  );
}
