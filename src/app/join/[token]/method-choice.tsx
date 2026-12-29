import { useTranslations } from "next-intl";
import type { PaymentMethod } from "@/generated/prisma/enums";

export type MethodOption = {
  method: PaymentMethod;
  label: string;
  /** Renewals, taxes and what the student has to do. */
  note: string;
  needsPhone: boolean;
};

type MethodChoiceProps = {
  options: MethodOption[];
  value: PaymentMethod;
  onChange: (method: PaymentMethod) => void;
};

/** With a single way to pay there is nothing to choose, and its note is shown next to the price. */
export function MethodChoice({ options, value, onChange }: MethodChoiceProps) {
  const t = useTranslations("join");
  if (options.length === 1) return <input type="hidden" name="method" value={value} />;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm leading-none font-medium">{t("method")}</legend>
      {options.map(({ method, label, note }) => (
        <label
          key={method}
          className="flex cursor-pointer gap-3 rounded-md border border-input bg-background p-3 has-checked:border-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
        >
          <input
            type="radio"
            name="method"
            value={method}
            checked={method === value}
            onChange={() => onChange(method)}
            aria-describedby={`method-${method}`}
            aria-label={label}
            className="mt-0.5 size-5 shrink-0 accent-primary outline-none"
          />
          <span>
            <span className="font-medium">{label}</span>
            <span id={`method-${method}`} className="mt-1 block text-sm text-muted-foreground">
              {note}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
