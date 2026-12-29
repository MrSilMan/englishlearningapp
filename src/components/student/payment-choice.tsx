import { useTranslations } from "next-intl";
import { Field } from "@/components/form/field";
import { Input } from "@/components/ui/input";
import type { PaymentMethod } from "@/generated/prisma/enums";
import type { FieldError } from "@/lib/form-state";

export type MethodOption = {
  method: PaymentMethod;
  label: string;
  /** Renewals, taxes and what the student has to do. */
  note: string;
  needsPhone: boolean;
};

type PaymentChoiceProps = {
  options: MethodOption[];
  value: MethodOption;
  onChange: (option: MethodOption) => void;
  /** Says which number is used when the field is left empty. */
  phoneHelp: string;
  phoneError: FieldError | undefined;
};

/** With a single way to pay there is nothing to choose, and the page shows its note somewhere else. */
export function PaymentChoice({ options, value, onChange, phoneHelp, phoneError }: PaymentChoiceProps) {
  const t = useTranslations("payment");
  return (
    <>
      {options.length === 1 ? (
        <input type="hidden" name="method" value={value.method} />
      ) : (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm leading-none font-medium">{t("method")}</legend>
          {options.map((option) => (
            <label
              key={option.method}
              className="flex cursor-pointer gap-3 rounded-md border border-input bg-background p-3 has-checked:border-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="method"
                value={option.method}
                checked={option.method === value.method}
                onChange={() => onChange(option)}
                aria-describedby={`method-${option.method}`}
                aria-label={option.label}
                className="mt-0.5 size-5 shrink-0 accent-primary outline-none"
              />
              <span>
                <span className="font-medium">{option.label}</span>
                <span id={`method-${option.method}`} className="mt-1 block text-sm text-muted-foreground">
                  {option.note}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {value.needsPhone && (
        <Field name="payerPhone" label={t("payerPhone")} help={phoneHelp} error={phoneError}>
          {(control) => <Input {...control} type="tel" inputMode="tel" autoComplete="off" className="h-11 bg-background" />}
        </Field>
      )}
    </>
  );
}
