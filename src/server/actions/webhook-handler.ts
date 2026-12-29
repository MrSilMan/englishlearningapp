import "server-only";
import * as Sentry from "@sentry/nextjs";
import type { PaymentProviderId } from "@/generated/prisma/enums";
import { getDb } from "@/server/db/client";
import { logger } from "@/server/logging/logger";
import { runWithRequestId } from "@/server/logging/request-context";
import { findProvider, getProviders } from "@/server/payments/registry";
import { receiveEvent } from "@/server/services/webhooks";

/** Receives a provider's message. Any answer other than 200 asks the provider to send it again. */
export function webhookHandler(providerId: PaymentProviderId) {
  return (request: Request): Promise<Response> =>
    runWithRequestId(request.headers.get("x-request-id"), async () => {
      const providers = getProviders();
      const provider = findProvider(providers, providerId);
      if (!provider) return answer(503, "not configured");
      try {
        // The signature covers the exact text that was sent, so it is read before anything parses it.
        const message = provider.readWebhook(await request.text(), request.headers);
        if (!message) {
          logger.warn("Webhook with an invalid signature", { provider: provider.id });
          return answer(400, "invalid signature");
        }
        if (!message.event) return answer(200, "ignored");
        return answer(200, await receiveEvent(getDb(), providers, provider, message.event));
      } catch (error) {
        logger.error("Webhook failed", { provider: provider.id, error });
        Sentry.captureException(error, { tags: { webhook: provider.id } });
        return answer(500, "failed");
      }
    });
}

const answer = (status: number, result: string) => Response.json({ result }, { status });
