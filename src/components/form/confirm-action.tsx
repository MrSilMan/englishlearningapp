"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { ActionError, ActionResult } from "@/lib/form-state";
import { FormError } from "./form-error";

type ConfirmActionProps = {
  action: () => Promise<ActionResult>;
  /** Used for both the button on the page and the one that confirms. */
  label: string;
  title: string;
  text: string;
  destructive?: boolean;
  /** For the button that closes the dialog, when "cancel" could mean the action itself. */
  dismissLabel?: string;
};

/** Asks before running a server action. The dialog stays open if the action is refused. */
export function ConfirmAction({ action, label, title, text, destructive, dismissLabel }: ConfirmActionProps) {
  const t = useTranslations("form");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<ActionError>();
  const [pending, startTransition] = useTransition();

  function changeOpen(next: boolean) {
    setError(undefined);
    setOpen(next);
  }

  function confirm() {
    startTransition(async () => {
      const result = await action();
      if (result.error) setError(result.error);
      else setOpen(false);
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={changeOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="outline">{label}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <FormError error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>{dismissLabel ?? t("cancel")}</AlertDialogCancel>
          <Button variant={destructive ? "destructive" : "default"} disabled={pending} onClick={confirm}>
            {pending ? t("working") : label}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
