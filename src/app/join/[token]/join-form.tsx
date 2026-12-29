"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Field } from "@/components/form/field";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  countryFromPhone,
  isCountryCode,
  LOCALE_COOKIE,
  localeForCountry,
  type CountryCode,
} from "@/config/markets";
import type { PaymentMethod } from "@/generated/prisma/enums";
import { MethodChoice, type MethodOption } from "./method-choice";
import type { JoinFormState } from "./actions";

type CountryOption = {
  code: CountryCode;
  label: string;
  /** Null when this link cannot be paid from that country. */
  price: string | null;
  /** Empty when nobody can pay online from there. */
  methods: MethodOption[];
  /** The lessons on that country's clock. */
  schedule: string;
  clock: string;
};

type JoinFormProps = {
  action: (previous: JoinFormState, formData: FormData) => Promise<JoinFormState>;
  group: { name: string; description: string | null; level: string; teacherName: string };
  planName: string;
  countries: CountryOption[];
  /** Used until the student chooses a country. */
  groupClock: { schedule: string; clock: string };
  defaults: { name: string; phone: string; email: string; country: CountryCode | null; method: PaymentMethod | null };
  validUntil: string;
};

export function JoinForm({ action, group, planName, countries, groupClock, defaults, validUntil }: JoinFormProps) {
  const t = useTranslations("join");
  const locale = useLocale();
  const router = useRouter();
  const { state, pending, form, dispatch, onSubmit } = useFormAction<JoinFormState>(action, {});
  const [country, setCountry] = useState(defaults.country);
  const [hasChosenCountry, setHasChosenCountry] = useState(false);
  const [chosenMethod, setChosenMethod] = useState(defaults.method);
  const errors = state.fields ?? {};
  const selected = countries.find(({ code }) => code === country);
  const { schedule, clock } = selected ?? groupClock;
  const methods = selected?.methods ?? [];
  const method = methods.find((option) => option.method === chosenMethod) ?? methods[0];

  function changeCountry(next: CountryCode | null) {
    setCountry(next);
    if (!next || localeForCountry(next) === locale) return;
    // Brazil has its own Portuguese. What was typed stays on the page.
    document.cookie = `${LOCALE_COOKIE}=${localeForCountry(next)}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }

  if (state.done) return <Done />;

  const details = [
    { label: t("teacher"), value: group.teacherName },
    { label: schedule ? `${t("schedule")} (${clock})` : t("schedule"), value: schedule || t("noSchedule") },
  ];

  return (
    <>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="mt-1 mb-6 text-muted-foreground">{t("intro")}</p>
      <Card className="mb-6">
        <CardContent className="grid gap-4">
          <div>
            <div className="flex items-start justify-between gap-3">
              <h2 className="min-w-0 text-lg font-semibold break-words">{group.name}</h2>
              <Badge variant="secondary">{t("level", { level: group.level })}</Badge>
            </div>
            {group.description && <p className="mt-1 text-sm whitespace-pre-line">{group.description}</p>}
          </div>
          <dl className="grid gap-3 text-sm">
            {details.map(({ label, value }) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="whitespace-pre-line">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="border-t pt-4">
            <p className="text-sm text-muted-foreground">
              {t("price")} · {planName}
            </p>
            <p aria-live="polite" className={selected?.price ? "text-xl font-semibold" : "mt-1"}>
              {selected ? (selected.price ?? t("priceUnavailable")) : t("priceNoCountry")}
            </p>
            {methods.length === 1 && <p className="mt-1 text-sm text-muted-foreground">{method?.note}</p>}
          </div>
        </CardContent>
      </Card>

      <form ref={form} action={dispatch} onSubmit={onSubmit} noValidate className="grid gap-5">
        <FormError error={state.error} />
        <Field name="name" label={t("name")} error={errors.name}>
          {(control) => (
            <Input {...control} defaultValue={defaults.name} autoComplete="name" maxLength={120} required className="h-11 bg-background" />
          )}
        </Field>
        <Field name="phone" label={t("phone")} help={t("phoneHelp")} error={errors.phone}>
          {(control) => (
            <Input
              {...control}
              type="tel"
              defaultValue={defaults.phone}
              autoComplete="tel"
              required
              className="h-11 bg-background"
              onChange={(event) => {
                const suggestion = countryFromPhone(event.target.value);
                if (suggestion && suggestion !== country && !hasChosenCountry) changeCountry(suggestion);
              }}
            />
          )}
        </Field>
        <Field name="country" label={t("country")} help={t("countryHelp")} error={errors.country}>
          {(control) => (
            <NativeSelect
              {...control}
              value={country ?? ""}
              required
              className="h-11 bg-background text-base"
              onChange={(event) => {
                setHasChosenCountry(true);
                changeCountry(isCountryCode(event.target.value) ? event.target.value : null);
              }}
            >
              <NativeSelectOption value="">{t("chooseCountry")}</NativeSelectOption>
              {countries.map(({ code, label }) => (
                <NativeSelectOption key={code} value={code}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field name="email" label={t("email")} help={t("emailHelp")} error={errors.email}>
          {(control) => (
            <Input
              {...control}
              type="email"
              defaultValue={defaults.email}
              autoComplete="email"
              maxLength={254}
              required
              className="h-11 bg-background"
            />
          )}
        </Field>
        {method && <MethodChoice options={methods} value={method.method} onChange={setChosenMethod} />}
        {method?.needsPhone && (
          <Field name="payerPhone" label={t("payerPhone")} help={t("payerPhoneHelp")} error={errors.payerPhone}>
            {(control) => <Input {...control} type="tel" inputMode="tel" autoComplete="off" className="h-11 bg-background" />}
          </Field>
        )}
        <Button type="submit" size="lg" className="h-12 text-base" disabled={pending}>
          {pending ? t("submitting") : t(method ? "submitAndPay" : "submit")}
        </Button>
        <p className="text-sm text-muted-foreground">
          {t("privacy")} {t("validUntil", { date: validUntil })}
        </p>
      </form>
    </>
  );
}

function Done() {
  const t = useTranslations("join");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="grid gap-3">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
        {t("doneTitle")}
      </h1>
      <p>{t("doneText")}</p>
    </div>
  );
}
