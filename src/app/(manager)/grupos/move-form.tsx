"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useFormAction } from "@/components/form/use-form-action";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { moveStudentsAction, type MoveState } from "./actions";
import { MoveMessage } from "./move-message";

export type MoveTarget = { id: string; name: string; freePlaces: number | null };

type MoveFormProps = {
  sourceGroupId: string;
  targets: MoveTarget[];
  submitLabel: string;
  /** The checkboxes or hidden inputs named "studentIds". */
  children: ReactNode;
};

/** Moves the students given by `children` to another group. */
export function MoveForm({ sourceGroupId, targets, submitLabel, children }: MoveFormProps) {
  const t = useTranslations("move");
  const selectId = useId();
  const [hint, setHint] = useState<string | null>(null);
  const { state, pending, form, dispatch, onSubmit } = useFormAction<MoveState>(moveStudentsAction, {});

  function submit(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    const problem = !data.has("studentIds") ? t("nothingSelected") : !data.get("targetGroupId") ? t("chooseTarget") : null;
    setHint(problem);
    if (problem) event.preventDefault();
    else onSubmit(event);
  }

  return (
    <form ref={form} action={dispatch} onSubmit={submit} className="grid gap-4">
      <input type="hidden" name="sourceGroupId" value={sourceGroupId} />
      {children}
      {targets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noTargets")}</p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid min-w-0 flex-1 basis-48 gap-2 sm:max-w-xs">
            <Label htmlFor={selectId}>{t("target")}</Label>
            <NativeSelect id={selectId} name="targetGroupId" defaultValue="">
              <NativeSelectOption value="">{t("choose")}</NativeSelectOption>
              {targets.map(({ id, name, freePlaces }) => (
                <NativeSelectOption key={id} value={id} disabled={freePlaces === 0}>
                  {freePlaces === null ? name : `${name} (${t("freePlaces", { count: freePlaces })})`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <Button type="submit" variant="outline" disabled={pending}>
            {submitLabel}
          </Button>
        </div>
      )}
      <MoveMessage state={state} hint={hint} />
    </form>
  );
}
