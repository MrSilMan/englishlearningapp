import "server-only";
import * as Sentry from "@sentry/nextjs";
import { headers } from "next/headers";
import type { ActionError } from "@/lib/form-state";
import { logger } from "@/server/logging/logger";
import { runWithRequestId } from "@/server/logging/request-context";

/**
 * Gives the logs a request ID, and turns an unexpected failure into a message,
 * so people keep what they typed. Do not call redirect() inside `run`: Next.js implements it as an error.
 */
export async function runAction<T extends object>(
  name: string,
  run: () => Promise<T>,
): Promise<T | { error: ActionError }> {
  return runWithRequestId((await headers()).get("x-request-id"), async () => {
    try {
      return await run();
    } catch (error) {
      logger.error("Action failed", { action: name, error });
      Sentry.captureException(error, { tags: { action: name } });
      return { error: "unexpected" };
    }
  });
}
