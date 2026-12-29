"use client";

import { useEffect } from "react";
import { openLinkAction } from "./actions";

export function MarkOpened({ token }: { token: string }) {
  useEffect(() => {
    // The page works without this, so a failed request is ignored.
    openLinkAction(token).catch(() => undefined);
  }, [token]);
  return null;
}
