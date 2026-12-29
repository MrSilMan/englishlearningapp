import { getDb } from "@/server/db/client";
import { getProviders } from "@/server/payments/registry";
import { expireLinksAndPayments, reconcilePayments, updateDueSubscriptions } from "@/server/services/billing-jobs";
import { createRenewalLinks } from "@/server/services/renewals";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Each one can run twice or at the same time as another, so a restart in the middle is safe. */
export const SCHEDULED_JOBS: Record<string, { every: number; run: () => Promise<void> }> = {
  "renewal-links": { every: HOUR, run: () => createRenewalLinks(getDb()) },
  "due-subscriptions": { every: HOUR, run: () => updateDueSubscriptions(getDb(), getProviders()) },
  "expired-links-and-payments": { every: HOUR, run: () => expireLinksAndPayments(getDb()) },
  "payment-reconciliation": { every: 5 * MINUTE, run: () => reconcilePayments(getDb(), getProviders(), "recent") },
  "slow-payment-reconciliation": { every: HOUR, run: () => reconcilePayments(getDb(), getProviders(), "old") },
};
