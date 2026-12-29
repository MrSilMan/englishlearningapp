import "server-only";
import * as Sentry from "@sentry/nextjs";
import { headers } from "next/headers";
import type { ActionError } from "@/lib/form-state";
import { requireManager } from "@/server/auth/session";
import { getDb, type Db } from "@/server/db/client";
import { logger } from "@/server/logging/logger";
import { runWithRequestId } from "@/server/logging/request-context";

/**
 * Every manager server action goes through here. It checks the login, gives the logs a request ID,
 * and turns an unexpected failure into a message, so the manager keeps what they typed.
 * Do not call redirect() inside `run`: Next.js implements it as an error.
 */
export async function managerAction<T extends object>(
  name: string,
  run: (context: { db: Db; managerId: string }) => Promise<T>,
): Promise<T | { error: ActionError }> {
  const manager = await requireManager();
  return runWithRequestId((await headers()).get("x-request-id"), async () => {
    try {
      return await run({ db: getDb(), managerId: manager.id });
    } catch (error) {
      logger.error("Manager action failed", { action: name, error });
      Sentry.captureException(error, { tags: { action: name } });
      return { error: "unexpected" };
    }
  });
}
