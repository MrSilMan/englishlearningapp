"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Field } from "@/components/form/field";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { isCountryCode, MARKETS } from "@/config/markets";
import { createLinkAction, type CreateLinkState } from "../actions";
import { SharePanel } from "../share-panel";

type Option = { value: string; label: string; disabled?: boolean };

type LinkFormProps = {
  groups: Option[];
  plans: Option[];
  countries: Option[];
  currencies: string[];
  defaults: { groupId: string; planId: string; name: string; phone: string; country: string; expiresOn: string };
};

/** "Criar outro link" starts again with an empty form. */
export function NewLink(props: LinkFormProps) {
  const [round, setRound] = useState(0);
  return <LinkForm key={round} {...props} onAnother={() => setRound(round + 1)} />;
}

function LinkForm({ groups, plans, countries, currencies, defaults, onAnother }: LinkFormProps & { onAnother: () => void }) {
  const t = useTranslations("links");
  const { state, pending, form, dispatch, onSubmit } = useFormAction<CreateLinkState>(createLinkAction, {});
  const errors = state.fields ?? {};
  // The country decides the currency. Without one it stays empty, so that nobody offers 20 Kz by accident.
  const currencyOf = (country: string) => (isCountryCode(country) ? MARKETS[country].currency : "");
  const [currency, setCurrency] = useState(() => currencyOf(defaults.country));

  if (state.created) return <SharePanel link={state.created} onAnother={onAnother} />;

  return (
    <form ref={form} action={dispatch} onSubmit={onSubmit} noValidate className="grid max-w-3xl gap-6">
      <FormError error={state.error} />
      <Card>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Field name="groupId" label={t("group")} error={errors.groupId}>
            {(control) => <Choice {...control} options={groups} defaultValue={defaults.groupId} empty={t("choose")} />}
          </Field>
          <Field name="planId" label={t("plan")} error={errors.planId}>
            {(control) => <Choice {...control} options={plans} defaultValue={defaults.planId} empty={t("choose")} />}
          </Field>
          <Field name="expiresOn" label={t("expires")} help={t("expiresHelp")} error={errors.expiresOn}>
            {(control) => <Input {...control} type="date" defaultValue={defaults.expiresOn} required />}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <fieldset aria-describedby="student-help">
            <legend className="font-semibold">{t("studentSection")}</legend>
            <p id="student-help" className="mt-1 mb-5 text-sm text-muted-foreground">
              {t("studentHelp")}
            </p>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field name="name" label={t("name")} error={errors.name} className="sm:col-span-2">
                {(control) => <Input {...control} defaultValue={defaults.name} maxLength={120} autoComplete="off" />}
              </Field>
              <Field name="country" label={t("country")} error={errors.country}>
                {(control) => (
                  <Choice
                    {...control}
                    options={countries}
                    defaultValue={defaults.country}
                    empty={t("countryUnknown")}
                    onChange={(event) => setCurrency(currencyOf(event.target.value))}
                  />
                )}
              </Field>
              <Field name="phone" label={t("phone")} help={t("phoneHelp")} error={errors.phone}>
                {(control) => <Input {...control} type="tel" defaultValue={defaults.phone} autoComplete="off" />}
              </Field>
            </div>
          </fieldset>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <fieldset aria-describedby="price-help">
            <legend className="font-semibold">{t("priceSection")}</legend>
            <p id="price-help" className="mt-1 mb-5 text-sm text-muted-foreground">
              {t("priceHelp")}
            </p>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field name="customAmount" label={t("amount")} error={errors.customAmount}>
                {(control) => <Input {...control} inputMode="decimal" autoComplete="off" />}
              </Field>
              <Field name="customCurrency" label={t("currency")} error={errors.customCurrency}>
                {(control) => (
                  <Choice
                    {...control}
                    options={currencies.map((code) => ({ value: code, label: code }))}
                    empty={t("choose")}
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value)}
                  />
                )}
              </Field>
            </div>
          </fieldset>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t("creating") : t("create")}
        </Button>
        <Button asChild variant="outline">
          <Link href="/links">{t("cancel")}</Link>
        </Button>
      </div>
    </form>
  );
}

function Choice({
  options,
  empty,
  ...props
}: Omit<React.ComponentProps<typeof NativeSelect>, "children"> & { options: Option[]; empty: string }) {
  return (
    <NativeSelect {...props}>
      <NativeSelectOption value="">{empty}</NativeSelectOption>
      {options.map(({ value, label, disabled }) => (
        <NativeSelectOption key={value} value={value} disabled={disabled}>
          {label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}
