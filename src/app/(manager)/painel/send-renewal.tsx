"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { FormError } from "@/components/form/form-error";
import { ShareLink } from "@/components/share-link";
import { Button } from "@/components/ui/button";
import type { SendRenewalResult } from "./actions";

type SendRenewalProps = {
  action: () => Promise<SendRenewalResult>;
  studentName: string;
  /** An address already exists, and it stops working when another one is created. */
  replaces: boolean;
};

export function SendRenewal({ action, studentName, replaces }: SendRenewalProps) {
  const t = useTranslations("renewals");
  const tLinks = useTranslations("links");
  const [result, setResult] = useState<SendRenewalResult>({});
  // Decided before the list reloads, so the note is only about addresses from before this one.
  const [replaced, setReplaced] = useState(false);
  const [pending, startTransition] = useTransition();

  function create() {
    setReplaced(replaces);
    startTransition(async () => {
      const next = await action();
      setResult(next);
    });
  }

  return (
    <>
      <FormError error={result.error} />
      {result.share ? (
        <div className="grid gap-3 rounded-md border bg-muted/50 p-4">
          <p className="text-sm">
            {tLinks("once")} {replaced && t("replaceHelp")}
          </p>
          <ShareLink {...result.share} />
        </div>
      ) : (
        <Button
          type="button"
          variant={replaces ? "outline" : "default"}
          className="justify-self-start"
          disabled={pending}
          onClick={create}
          aria-label={`${t(replaces ? "replace" : "create")}: ${studentName}`}
        >
          {t(pending ? "creating" : replaces ? "replace" : "create")}
        </Button>
      )}
    </>
  );
}
