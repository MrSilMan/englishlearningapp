import { getEnv } from "@/config/env";

/** Students who pay each period can renew from this many days before the due date. */
export const RENEWAL_OPENS_DAYS = 5;

export type BillingPolicy = {
  /** Days after the due date before a student is shown as overdue. */
  graceDays: number;
  /** Days after the due date before an overdue student loses the place. */
  expiryDays: number;
};

export function getBillingPolicy(): BillingPolicy {
  const { RENEWAL_GRACE_DAYS: graceDays, OVERDUE_EXPIRY_DAYS: expiryDays } = getEnv();
  return { graceDays, expiryDays };
}

export const daysAfter = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000);
