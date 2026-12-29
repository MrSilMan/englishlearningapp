import { getEnv } from "@/config/env";
import type { DbOrTx } from "@/server/db/client";
import { logger } from "@/server/logging/logger";
import { createAccessLink } from "@/server/services/student-access";
import { accessEmail } from "./access-email";
import type { EmailProvider } from "./provider";

export async function sendAccessEmail(db: DbOrTx, provider: EmailProvider, studentId: string): Promise<void> {
  const link = await createAccessLink(db, studentId);
  // Deactivated for good, or the email address was removed, since the link was requested.
  if (!link) return;
  const url = new URL(`/conta/acesso/${link.token}`, getEnv().APP_URL).href;
  await provider.send(accessEmail(link, url));
  logger.info("Access email sent", { studentId });
}
