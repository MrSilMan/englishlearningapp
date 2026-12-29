import type { Db } from "@/server/db/client";
import { logger } from "@/server/logging/logger";
import type { PaymentNotice, PaymentProvider, ProviderEvent } from "@/server/payments/provider";
import { findProvider, type Providers } from "@/server/payments/registry";
import { closeCheckouts } from "./checkout";
import { applyNotice } from "./payments";

/**
 * Saves a verified event and applies it. If anything fails, `processedAt` stays empty and the error
 * reaches the provider, which sends the event again later. Every step is safe to repeat.
 */
export async function receiveEvent(
  db: Db,
  providers: Providers,
  provider: PaymentProvider,
  event: ProviderEvent,
): Promise<"processed" | "duplicate"> {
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
  if (notice) await applyAndFollowUp(db, providers, provider, notice);
  await db.webhookEvent.update({ where, data: { processedAt: new Date() } });
  return "processed";
}

/**
 * Asks the provider about a payment that is still open here, for when its message was lost.
 * Safe to run at the same time as that message.
 */
export async function reconcilePayment(db: Db, providers: Providers, paymentId: string): Promise<"updated" | "unchanged"> {
  const payment = await db.payment.findFirst({
    where: { id: paymentId, status: { in: ["PENDING", "PROCESSING"] } },
    select: { provider: true, checkoutSessionId: true },
  });
  const provider = payment && findProvider(providers, payment.provider);
  if (!provider || !payment.checkoutSessionId) return "unchanged";
  const notice = await provider.checkPayment(payment.checkoutSessionId);
  if (!notice) return "unchanged";
  logger.info("Payment reconciled", { paymentId, provider: provider.id, kind: notice.kind });
  await applyAndFollowUp(db, providers, provider, notice);
  return "updated";
}

async function applyAndFollowUp(db: Db, providers: Providers, provider: PaymentProvider, notice: PaymentNotice): Promise<void> {
  const next = await db.$transaction((tx) => applyNotice(tx, provider.id, notice));
  if (next.cancelSubscription) await provider.cancelSubscription(next.cancelSubscription);
  // The student may have opened checkouts with several providers.
  if (next.closeCheckouts) await closeCheckouts(db, providers, next.closeCheckouts);
}
