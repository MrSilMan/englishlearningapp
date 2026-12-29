"use client";

import { useTranslations } from "next-intl";
import { Field } from "@/components/form/field";
import { FormButtons } from "@/components/form/form-buttons";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { FormState } from "@/lib/form-state";

type StudentFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  cancelHref: string;
  countries: { value: string; label: string }[];
  student: { name: string; phone: string; email: string; country: string };
};

export function StudentForm({ action, cancelHref, countries, student }: StudentFormProps) {
  const t = useTranslations("students");
  const { state, pending, form, dispatch, onSubmit } = useFormAction<FormState>(action, {});
  const errors = state.fields ?? {};

  return (
    <form ref={form} action={dispatch} onSubmit={onSubmit} noValidate className="grid max-w-3xl gap-6">
      <FormError error={state.error} />
      <Card>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Field name="name" label={t("name")} error={errors.name}>
            {(control) => <Input {...control} defaultValue={student.name} maxLength={120} autoComplete="off" required />}
          </Field>
          <Field name="email" label={t("email")} error={errors.email}>
            {(control) => (
              <Input {...control} type="email" defaultValue={student.email} autoComplete="off" required />
            )}
          </Field>
          <Field name="country" label={t("country")} help={t("countryHelp")} error={errors.country}>
            {(control) => (
              <NativeSelect {...control} defaultValue={student.country}>
                {countries.map(({ value, label }) => (
                  <NativeSelectOption key={value} value={value}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field name="phone" label={t("phone")} help={t("phoneHelp")} error={errors.phone}>
            {(control) => <Input {...control} type="tel" defaultValue={student.phone} autoComplete="off" required />}
          </Field>
        </CardContent>
      </Card>
      <FormButtons pending={pending} cancelHref={cancelHref} />
    </form>
  );
}
