"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmAction } from "@/components/form/confirm-action";
import { regenerateLinkAction, revokeLinkAction } from "../actions";
import type { SharedLink } from "../share";
import { SharePanel } from "../share-panel";

export function LinkActions({ id, canRevoke }: { id: string; canRevoke: boolean }) {
  const t = useTranslations("links");
  const [created, setCreated] = useState<SharedLink>();
  if (created) return <SharePanel link={created} />;

  async function regenerate() {
    const result = await regenerateLinkAction(id);
    if (result.created) setCreated(result.created);
    return result;
  }

  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmAction
        action={regenerate}
        label={t("regenerate")}
        title={t("regenerateTitle")}
        text={t("regenerateText")}
      />
      {canRevoke && (
        <ConfirmAction
          action={() => revokeLinkAction(id)}
          label={t("revoke")}
          title={t("revokeTitle")}
          text={t("revokeText")}
          destructive
        />
      )}
    </div>
  );
}
