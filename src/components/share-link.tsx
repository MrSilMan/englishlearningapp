"use client";

import { CopyIcon, SendIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** A personal link to copy or send. It is shown once, because only its hash is stored. */
export function ShareLink({ url, whatsappUrl }: { url: string; whatsappUrl: string }) {
  const t = useTranslations("links");
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [copyResult, setCopyResult] = useState<"copied" | "copyFailed" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopyResult("copied");
    } catch {
      // Browsers can refuse, for example on an address without HTTPS.
      input.current?.select();
      setCopyResult("copyFailed");
    }
  }

  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor={id}>{t("url")}</Label>
        <Input ref={input} id={id} value={url} readOnly onFocus={(event) => event.target.select()} className="font-mono" />
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={copy}>
          <CopyIcon aria-hidden="true" />
          {t("copy")}
        </Button>
        <Button asChild variant="outline">
          <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
            <SendIcon aria-hidden="true" />
            {t("send")}
          </a>
        </Button>
      </div>
      <p role="status" className={copyResult === "copyFailed" ? "text-sm text-destructive" : "text-sm text-emerald-800"}>
        {copyResult && t(copyResult)}
      </p>
    </>
  );
}
