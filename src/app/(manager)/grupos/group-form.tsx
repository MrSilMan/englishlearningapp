"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Field } from "@/components/form/field";
import { FormButtons } from "@/components/form/form-buttons";
import { FormError } from "@/components/form/form-error";
import { useFormAction } from "@/components/form/use-form-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { CefrLevel } from "@/generated/prisma/enums";
import type { FormState } from "@/lib/form-state";

type Option = { value: string; label: string };
type Lesson = { weekday: number; start: string; end: string };

type GroupFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  weekdays: Option[];
  timeZones: Option[];
  cancelHref: string;
  group: {
    name: string;
    description: string | null;
    level: CefrLevel;
    teacherName: string;
    timeZone: string;
    schedule: Lesson[];
    capacity: number | null;
    whatsappInviteUrl: string | null;
  };
};

export function GroupForm({ action, weekdays, timeZones, cancelHref, group }: GroupFormProps) {
  const t = useTranslations("groups");
  const { state, pending, form, dispatch, onSubmit } = useFormAction<FormState>(action, {});
  const errors = state.fields ?? {};

  return (
    <form ref={form} action={dispatch} onSubmit={onSubmit} noValidate className="grid max-w-3xl gap-6">
      <FormError error={state.error} />
      <Card>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Field name="name" label={t("name")} error={errors.name} className="sm:col-span-2">
            {(control) => <Input {...control} defaultValue={group.name} maxLength={100} required />}
          </Field>
          <Field name="level" label={t("level")} error={errors.level}>
            {(control) => (
              <NativeSelect {...control} defaultValue={group.level}>
                {Object.values(CefrLevel).map((level) => (
                  <NativeSelectOption key={level}>{level}</NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field name="teacherName" label={t("teacher")} error={errors.teacherName}>
            {(control) => <Input {...control} defaultValue={group.teacherName} maxLength={100} required />}
          </Field>
          <Field
            name="description"
            label={t("description")}
            optional
            error={errors.description}
            className="sm:col-span-2"
          >
            {(control) => <Textarea {...control} defaultValue={group.description ?? ""} maxLength={1000} />}
          </Field>
          <Field name="capacity" label={t("capacity")} help={t("capacityHelp")} optional error={errors.capacity}>
            {(control) => <Input {...control} inputMode="numeric" defaultValue={group.capacity ?? ""} />}
          </Field>
          <Field
            name="whatsappInviteUrl"
            label={t("whatsapp")}
            help={t("whatsappHelp")}
            optional
            error={errors.whatsappInviteUrl}
          >
            {(control) => <Input {...control} type="url" defaultValue={group.whatsappInviteUrl ?? ""} />}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-5">
          <Field
            name="timeZone"
            label={t("timeZone")}
            help={t("timeZoneHelp")}
            error={errors.timeZone}
            className="sm:max-w-xs"
          >
            {(control) => (
              <NativeSelect {...control} defaultValue={group.timeZone}>
                {timeZones.map(({ value, label }) => (
                  <NativeSelectOption key={value} value={value}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </Field>
          <ScheduleFields initial={group.schedule} weekdays={weekdays} errors={errors} />
        </CardContent>
      </Card>
      <FormButtons pending={pending} cancelHref={cancelHref} />
    </form>
  );
}

function ScheduleFields({
  initial,
  weekdays,
  errors,
}: {
  initial: Lesson[];
  weekdays: Option[];
  errors: NonNullable<FormState["fields"]>;
}) {
  const t = useTranslations("groups");
  const nextKey = useRef(initial.length);
  const addButton = useRef<HTMLButtonElement>(null);
  const [lessons, setLessons] = useState(() => initial.map((lesson, key) => ({ ...lesson, key })));

  function add() {
    const key = nextKey.current++;
    setLessons((current) => [...current, { key, weekday: 1, start: "", end: "" }]);
  }

  function remove(key: number) {
    setLessons((current) => current.filter((lesson) => lesson.key !== key));
    addButton.current?.focus();
  }

  return (
    <fieldset className="grid gap-4">
      <legend className="mb-3 text-sm font-medium">{t("schedule")}</legend>
      {lessons.map((lesson, index) => (
        <fieldset
          key={lesson.key}
          className="grid grid-cols-2 items-start gap-3 rounded-md border p-3 sm:grid-cols-[2fr_1fr_1fr_auto]"
        >
          <legend className="sr-only">{t("lesson", { number: index + 1 })}</legend>
          <Field
            id={`schedule.${index}.weekday`}
            name="schedule.weekday"
            label={t("weekday")}
            error={errors[`schedule.${index}.weekday`]}
            className="col-span-2 sm:col-span-1"
          >
            {(control) => (
              <NativeSelect {...control} defaultValue={String(lesson.weekday)}>
                {weekdays.map(({ value, label }) => (
                  <NativeSelectOption key={value} value={value}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field
            id={`schedule.${index}.start`}
            name="schedule.start"
            label={t("start")}
            error={errors[`schedule.${index}.start`]}
          >
            {(control) => <Input {...control} type="time" defaultValue={lesson.start} required />}
          </Field>
          <Field
            id={`schedule.${index}.end`}
            name="schedule.end"
            label={t("end")}
            error={errors[`schedule.${index}.end`]}
          >
            {(control) => <Input {...control} type="time" defaultValue={lesson.end} required />}
          </Field>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("removeLesson", { number: index + 1 })}
            onClick={() => remove(lesson.key)}
            className="sm:mt-[1.375rem]"
          >
            <XIcon aria-hidden="true" />
          </Button>
        </fieldset>
      ))}
      <Button ref={addButton} type="button" variant="outline" className="justify-self-start" onClick={add}>
        <PlusIcon aria-hidden="true" />
        {t("addLesson")}
      </Button>
    </fieldset>
  );
}
