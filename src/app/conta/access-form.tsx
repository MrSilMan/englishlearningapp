"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Field } from "@/components/form/field";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requestAccessAction, type AccessRequestState } from "./actions";

export function AccessForm({ minutes }: { minutes: number }) {
  // A new key starts again with an empty form.
  const [round, setRound] = useState(0);
  return <RequestLink key={round} minutes={minutes} onAnother={() => setRound(round + 1)} />;
}

function RequestLink({ minutes, onAnother }: { minutes: number; onAnother: () => void }) {
  const t = useTranslations("access");
  const { state, pending, form, dispatch, onSubmit } = useFormAction<AccessRequestState>(requestAccessAction, {});
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (state.sentTo) heading.current?.focus();
  }, [state.sentTo]);

  if (state.sentTo) {
    return (
      <div className="grid gap-3">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
          {t("sentTitle")}
        </h1>
        <p className="break-words">{t("sentText", { email: state.sentTo, minutes })}</p>
        <p className="text-sm text-muted-foreground">{t("sentHelp")}</p>
        <Button type="button" variant="outline" size="lg" className="mt-3 h-12 text-base" onClick={onAnother}>
          {t("another")}
        </Button>
      </div>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="mt-1 mb-6 text-muted-foreground">{t("intro")}</p>
      <form ref={form} action={dispatch} onSubmit={onSubmit} noValidate className="grid gap-5">
        <FormError error={state.error} />
        <Field name="email" label={t("email")} error={state.fields?.email}>
          {(control) => (
            <Input {...control} type="email" autoComplete="email" maxLength={254} required className="h-11 bg-background" />
          )}
        </Field>
        <Button type="submit" size="lg" className="h-12 text-base" disabled={pending}>
          {t(pending ? "submitting" : "submit")}
        </Button>
      </form>
    </>
  );
}
