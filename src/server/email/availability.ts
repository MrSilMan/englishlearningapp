import type { Env } from "@/config/env";

/** Development saves emails to a folder, so only production needs SMTP settings. */
export const canSendEmail = (env: Env): boolean => Boolean(env.SMTP_URL) || env.NODE_ENV !== "production";
