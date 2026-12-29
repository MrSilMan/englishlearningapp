import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

type FilterSelectProps = { name: string; label: string; all: string; value: string | undefined; children: ReactNode };

export function FilterSelect({ name, label, all, value, children }: FilterSelectProps) {
  return (
    <div className="grid min-w-0 flex-1 basis-36 gap-2 sm:max-w-44">
      <Label htmlFor={name}>{label}</Label>
      <NativeSelect id={name} name={name} defaultValue={value ?? ""} className="bg-background">
        <NativeSelectOption value="">{all}</NativeSelectOption>
        {children}
      </NativeSelect>
    </div>
  );
}
