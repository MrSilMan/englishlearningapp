import type { CountryCode, Locale } from "@/config/markets";
import type { Prisma } from "@/generated/prisma/client";
import type { PaymentMethod, PaymentProviderId, PlanInterval, RenewalMode } from "@/generated/prisma/enums";

/** One way to pay, and where it can be used. */
export type MethodSupport = {
  method: PaymentMethod;
  countries: readonly CountryCode[];
  currencies: readonly string[];
  /** AUTOMATIC means the provider charges every renewal by itself. */
  renewalMode: RenewalMode;
  refunds: boolean;
};

export type CheckoutInput = {
  /** Our payment. Also stops a repeated request from opening a second checkout. */
  paymentId: string;
  subscriptionId: string;
  method: PaymentMethod;
  amount: number;
  currency: string;
  interval: PlanInterval;
  description: string;
  email: string;
  locale: Locale;
  expiresAt: Date;
  /** Page shown after paying. The provider's reference is added to it. */
  statusUrl: (reference: string) => string;
  cancelUrl: string;
};

export type Checkout = {
  reference: string;
  state: "open" | "complete" | "expired";
  /** Where the student pays. Null once it is no longer open. */
  url: string | null;
  email: string | null;
};

/** A verified message from the provider. `data` holds only what is needed: no personal details. */
export type ProviderEvent = { id: string; type: string; data: Prisma.InputJsonObject };

type Charge = {
  /** The provider's ID for this charge. The same charge always has the same ID. */
  providerPaymentId: string;
  /** Our IDs, sent when the checkout was created. */
  paymentId: string;
  subscriptionId: string;
  isFirst: boolean;
  amount: number;
  currency: string;
};

/** What happened, in the same words for every provider. */
export type PaymentNotice =
  | (Charge & {
      kind: "paid";
      paidAt: Date;
      period: { start: Date; end: Date };
      providerSubscriptionId: string;
      customerId: string | null;
    })
  | (Charge & { kind: "failed"; providerSubscriptionId: string })
  | { kind: "checkoutCompleted"; paymentId: string }
  | { kind: "checkoutExpired"; paymentId: string }
  | {
      kind: "subscriptionChanged";
      providerSubscriptionId: string;
      state: "active" | "overdue" | "canceled" | "unpaid";
      cancelAtPeriodEnd: boolean;
      endedAt: Date | null;
    }
  | { kind: "refunded"; providerPaymentIds: string[] };

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  /** Only the methods turned on in the configuration. */
  readonly methods: readonly MethodSupport[];
  startCheckout(input: CheckoutInput): Promise<Checkout>;
  getCheckout(reference: string): Promise<Checkout>;
  /** Stops an open checkout. Returns how it ended, because the student may have just paid. */
  closeCheckout(reference: string): Promise<Checkout>;
  /** Ends a renewal now, without a refund. Safe to repeat. */
  cancelSubscription(reference: string): Promise<void>;
  /** Returns null when the signature is wrong. `event` is null for messages this app does not use. */
  readWebhook(rawBody: string, headers: Pick<Headers, "get">): { event: ProviderEvent | null } | null;
  /** May ask the provider for its current state, because messages can arrive late or in the wrong order. */
  readNotice(event: ProviderEvent): Promise<PaymentNotice | null>;
}
