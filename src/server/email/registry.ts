import type { Env } from "@/config/env";
import { canSendEmail } from "./availability";
import { createFileProvider } from "./file";
import type { EmailProvider } from "./provider";
import { createSmtpProvider } from "./smtp";

const DEVELOPMENT_FOLDER = ".emails";

/** Null in production without SMTP settings. The pages find out through `canSendEmail`. */
export function createEmailProvider(env: Env): EmailProvider | null {
  if (env.SMTP_URL && env.EMAIL_FROM) return createSmtpProvider({ url: env.SMTP_URL, from: env.EMAIL_FROM });
  return canSendEmail(env) ? createFileProvider(DEVELOPMENT_FOLDER) : null;
}
