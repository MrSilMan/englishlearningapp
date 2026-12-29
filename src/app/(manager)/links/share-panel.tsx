"use client";

import { CopyIcon, SendIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SharedLink } from "./share";

/** The only place that ever shows the full address of a link. */
export function SharePanel({ link, onAnother }: { link: SharedLink; onAnother?: () => void }) {
  const t = useTranslations("links");
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [copyResult, setCopyResult] = useState<"copied" | "copyFailed" | null>(null);

  useEffect(() => heading.current?.focus(), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopyResult("copied");
    } catch {
      // Browsers can refuse, for example on an address without HTTPS.
      input.current?.select();
      setCopyResult("copyFailed");
    }
  }

  return (
    <Card className="max-w-3xl">
      <CardContent className="grid gap-4">
        <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">
          {t("createdTitle")}
        </h2>
        <p>{t("once")}</p>
        <div className="grid gap-2">
          <Label htmlFor="link-url">{t("url")}</Label>
          <Input
            ref={input}
            id="link-url"
            value={link.url}
            readOnly
            onFocus={(event) => event.target.select()}
            className="font-mono"
          />
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="button" onClick={copy}>
            <CopyIcon aria-hidden="true" />
            {t("copy")}
          </Button>
          <Button asChild variant="outline">
            <a href={link.whatsappUrl} target="_blank" rel="noopener noreferrer">
              <SendIcon aria-hidden="true" />
              {t("send")}
            </a>
          </Button>
        </div>
        <p role="status" className={copyResult === "copyFailed" ? "text-sm text-destructive" : "text-sm text-emerald-800"}>
          {copyResult && t(copyResult)}
        </p>
        <div className="flex flex-wrap gap-3 border-t pt-4">
          {onAnother && (
            <Button type="button" variant="ghost" onClick={onAnother}>
              {t("another")}
            </Button>
          )}
          <Button asChild variant="ghost">
            <Link href={`/links/${link.id}`}>{t("view")}</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
