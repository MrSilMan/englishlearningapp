"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { ShareLink } from "@/components/share-link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { SharedLink } from "./share";

export function SharePanel({ link, onAnother }: { link: SharedLink; onAnother?: () => void }) {
  const t = useTranslations("links");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <Card className="max-w-3xl">
      <CardContent className="grid gap-4">
        <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">
          {t("createdTitle")}
        </h2>
        <p>{t("once")}</p>
        <ShareLink url={link.url} whatsappUrl={link.whatsappUrl} />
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
