import type { Db } from "@/server/db/client";
import { logger } from "@/server/logging/logger";
import type { PaymentProvider, ProviderEvent } from "@/server/payments/provider";
import { closeCheckouts } from "./checkout";
import { applyNotice } from "./payments";

/**
 * Saves a verified event and applies it. If anything fails, `processedAt` stays empty and the error
 * reaches the provider, which sends the event again later. Every step is safe to repeat.
 */
export async function receiveEvent(db: Db, provider: PaymentProvider, event: ProviderEvent): Promise<"processed" | "duplicate"> {
  const { id: providerEventId, type } = event;
  const log = { provider: provider.id, providerEventId, type };
  const where = { provider_providerEventId: { provider: provider.id, providerEventId } };
  // The same event can arrive several times at once, so an existing row is not an error.
  await db.webhookEvent.createMany({
    data: { provider: provider.id, providerEventId, type, payload: event.data },
    skipDuplicates: true,
  });
  const { processedAt } = await db.webhookEvent.findUniqueOrThrow({ where, select: { processedAt: true } });
  if (processedAt) {
    logger.info("Webhook repeated", log);
    return "duplicate";
  }
  logger.info("Webhook received", log);

  const notice = await provider.readNotice(event);
  if (notice) {
    const next = await db.$transaction((tx) => applyNotice(tx, provider.id, notice));
    if (next.cancelSubscription) await provider.cancelSubscription(next.cancelSubscription);
    if (next.closeCheckouts) await closeCheckouts(db, [provider], next.closeCheckouts);
  }
  await db.webhookEvent.update({ where, data: { processedAt: new Date() } });
  return "processed";
}
