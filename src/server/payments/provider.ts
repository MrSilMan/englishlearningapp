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
  /** How long the student has to pay before starting again. */
  minutesToPay: number;
  /** The student approves in an app, which is found by phone number. */
  needsPhone?: boolean;
  /** Who pays the Brazilian IOF tax, when there is one. */
  iof?: "student" | "business";
};

export type CheckoutInput = {
  /** Our payment. Also stops a repeated request from opening a second checkout. */
  paymentId: string;
  subscriptionId: string;
  method: PaymentMethod;
  renewalMode: RenewalMode;
  amount: number;
  currency: string;
  interval: PlanInterval;
  description: string;
  /** Fills in the provider's page. Null when whoever is paying has not shown who they are. */
  email: string | null;
  /** For methods approved in a phone app, in E.164. Sent to the provider and never saved. */
  payerPhone: string | null;
  locale: Locale;
  expiresAt: Date;
  /** Page shown after paying. The provider's reference is added to it. */
  statusUrl: (reference: string) => string;
  cancelUrl: string;
};

export type Checkout = {
  /** Must be hard to guess: it also proves which browser opened the checkout. */
  reference: string;
  /** "complete" means there is nothing left for the student to do. The money may still be on its way. */
  state: "open" | "complete" | "expired";
  /** The provider's own page. Null when the student pays in an app and waits on ours. */
  url: string | null;
  /** The email or phone number that was asked to pay, if the provider says so. */
  payer: string | null;
};

/** A verified message from the provider. `data` holds only what is needed: no personal details. */
export type ProviderEvent = { id: string; type: string; occurredAt: Date; data: Prisma.InputJsonObject };

type Charge = {
  /** The provider's ID for this charge. The same charge always has the same ID. */
  providerPaymentId: string;
  /** Our payment, sent when the checkout was created. Renewals keep the ID of the first one. */
  paymentId: string;
  isFirst: boolean;
  amount: number;
  currency: string;
};

/** What happened, in the same words for every provider. */
export type PaymentNotice =
  | (Charge & {
      kind: "paid";
      paidAt: Date;
      customerId: string | null;
      /** What the provider renews by itself, and the time it covers. Null for a single payment. */
      renewal: { providerSubscriptionId: string; start: Date; end: Date } | null;
    })
  | (Charge & { kind: "failed"; providerSubscriptionId: string })
  | { kind: "checkoutCompleted"; paymentId: string }
  | { kind: "checkoutClosed"; paymentId: string; status: "FAILED" | "EXPIRED"; failureCode?: "rejected" }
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
  /**
   * Asks the provider what happened to a checkout, for when its message never arrives.
   * Returns null while there is nothing new.
   */
  checkPayment(reference: string): Promise<PaymentNotice | null>;
  /** Stops future charges. What is already paid keeps working until its end. Safe to repeat. */
  stopRenewing(providerSubscriptionId: string): Promise<void>;
  /** A page where the student can pay a charge that was refused, or null when nothing is owed. */
  getOverduePage(providerSubscriptionId: string): Promise<string | null>;
  /** Ends a renewal now, without a refund. Safe to repeat. */
  cancelSubscription(reference: string): Promise<void>;
  /** Returns null when the signature is wrong. `event` is null for messages this app does not use. */
  readWebhook(rawBody: string, headers: Pick<Headers, "get">): { event: ProviderEvent | null } | null;
  /** May ask the provider for its current state, because messages can arrive late or in the wrong order. */
  readNotice(event: ProviderEvent): Promise<PaymentNotice | null>;
}
