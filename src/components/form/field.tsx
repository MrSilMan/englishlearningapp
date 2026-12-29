"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import type { FieldError } from "@/lib/form-state";
import { cn } from "@/lib/utils";

type ControlProps = {
  id: string;
  name: string;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
};

type FieldProps = {
  name: string;
  /** Only needed when several fields share a name. */
  id?: string;
  label: string;
  help?: string;
  optional?: boolean;
  error?: FieldError;
  className?: string;
  children: (control: ControlProps) => ReactNode;
};

/** Connects a label, help text and error message to one form control. */
export function Field({ name, id = name, label, help, optional, error, className, children }: FieldProps) {
  const t = useTranslations();
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={cn("grid content-start gap-2", className)}>
      <Label htmlFor={id}>
        {label}
        {optional && <span className="font-normal text-muted-foreground">{t("form.optional")}</span>}
      </Label>
      {children({
        id,
        name,
        "aria-invalid": Boolean(error),
        "aria-describedby": [helpId, errorId].filter(Boolean).join(" ") || undefined,
      })}
      {help && (
        <p id={helpId} className="text-sm text-muted-foreground">
          {help}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {t(`fieldErrors.${error}`)}
        </p>
      )}
    </div>
  );
}
