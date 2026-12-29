import Stripe from "stripe";
import { z } from "zod";
import { COUNTRY_CODES, MARKETS } from "@/config/markets";
import type { PlanInterval } from "@/generated/prisma/enums";
import type { Checkout, CheckoutInput, MethodSupport, PaymentNotice, PaymentProvider, ProviderEvent } from "./provider";

type StripeOptions = {
  secretKey: string;
  webhookSecret: string;
  card: boolean;
  /** A fake Stripe for tests. See `STRIPE_API_URL`. */
  apiUrl?: string;
};

const RECURRING: Record<PlanInterval, Stripe.Checkout.SessionCreateParams.LineItem.PriceData.Recurring> = {
  MONTH: { interval: "month", interval_count: 1 },
  QUARTER: { interval: "month", interval_count: 3 },
  YEAR: { interval: "year", interval_count: 1 },
};

export function createStripeProvider({ secretKey, webhookSecret, card, apiUrl }: StripeOptions): PaymentProvider {
  const api = apiUrl ? new URL(apiUrl) : null;
  const stripe = new Stripe(secretKey, {
    timeout: 15_000,
    maxNetworkRetries: 2,
    telemetry: false,
    ...(api && { protocol: "http", host: api.hostname, port: api.port }),
  });

  const methods: MethodSupport[] = [];
  if (card) {
    methods.push({
      method: "CARD",
      countries: COUNTRY_CODES,
      currencies: [...new Set(COUNTRY_CODES.map((code) => MARKETS[code].currency))],
      renewalMode: "AUTOMATIC",
      refunds: true,
    });
  }

  const getCheckout = async (reference: string) => toCheckout(await stripe.checkout.sessions.retrieve(reference));

  return {
    id: "STRIPE",
    methods,

    async startCheckout(input: CheckoutInput) {
      const { paymentId, subscriptionId } = input;
      const session = await stripe.checkout.sessions.create(
        {
          mode: "subscription",
          allowed_payment_method_types: ["card"],
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: input.currency.toLowerCase(),
                unit_amount: input.amount,
                recurring: RECURRING[input.interval],
                product_data: { name: input.description },
              },
            },
          ],
          // The student pays the agreed amount in the agreed currency. Stripe must not convert it.
          adaptive_pricing: { enabled: false },
          // The email typed now. Reusing the Stripe customer could show a visitor someone else's details.
          customer_email: input.email,
          client_reference_id: paymentId,
          subscription_data: { metadata: { paymentId, subscriptionId } },
          locale: input.locale === "pt-BR" ? "pt-BR" : "pt",
          expires_at: Math.floor(input.expiresAt.getTime() / 1000),
          success_url: input.statusUrl("{CHECKOUT_SESSION_ID}"),
          cancel_url: input.cancelUrl,
        },
        { idempotencyKey: `checkout-${paymentId}` },
      );
      return toCheckout(session);
    },

    getCheckout,

    async closeCheckout(reference) {
      try {
        return toCheckout(await stripe.checkout.sessions.expire(reference));
      } catch (error) {
        const checkout = await getCheckout(reference);
        if (checkout.state === "open") throw error;
        return checkout;
      }
    },

    async cancelSubscription(reference) {
      try {
        await stripe.subscriptions.cancel(reference);
      } catch (error) {
        // Stripe also refuses when it is already cancelled, which is the result we want.
        const { status } = await stripe.subscriptions.retrieve(reference);
        if (status !== "canceled" && status !== "incomplete_expired") throw error;
      }
    },

    readWebhook(rawBody, headers) {
      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(rawBody, headers.get("stripe-signature") ?? "", webhookSecret);
      } catch (error) {
        if (error instanceof Stripe.errors.StripeSignatureVerificationError) return null;
        throw error;
      }
      const schema = isHandled(event.type) ? DATA[event.type] : null;
      return { event: schema && { id: event.id, type: event.type, data: schema.parse(event.data.object) } };
    },

    async readNotice(event) {
      if (!isHandled(event.type)) return null;
      switch (event.type) {
        case "checkout.session.completed":
        case "checkout.session.expired": {
          const { client_reference_id: paymentId } = checkoutData.parse(event.data);
          const kind = event.type === "checkout.session.expired" ? "checkoutExpired" : "checkoutCompleted";
          return paymentId ? { kind, paymentId } : null;
        }
        case "invoice.paid":
        case "invoice.payment_failed":
          return readInvoice(event);
        case "customer.subscription.updated":
        case "customer.subscription.deleted": {
          const { id } = subscriptionData.parse(event.data);
          return readSubscription(await stripe.subscriptions.retrieve(id));
        }
        case "charge.refunded": {
          const { payment_intent: intent, refunded } = chargeData.parse(event.data);
          if (!refunded || !intent) return null;
          // Subscription payments are saved with the ID of their invoice, which the charge does not include.
          const { data } = await stripe.invoicePayments.list({
            payment: { type: "payment_intent", payment_intent: intent },
          });
          return { kind: "refunded", providerPaymentIds: [intent, ...data.map(({ invoice }) => idOf(invoice))] };
        }
      }
    },
  };
}

function toCheckout({ status, ...session }: Stripe.Checkout.Session): Checkout {
  return {
    reference: session.id,
    state: status === "complete" ? "complete" : status === "expired" ? "expired" : "open",
    url: session.url,
    email: session.customer_email,
  };
}

const idOf = (value: string | { id: string }) => (typeof value === "string" ? value : value.id);
const date = (seconds: number) => new Date(seconds * 1000);

/*
 * What this app needs from each Stripe message. Zod drops everything else, so names, emails and
 * card details are never saved. These are also the events to choose when creating the webhook in Stripe.
 */
const reference = z.union([z.string(), z.object({ id: z.string() }).transform(({ id }) => id)]);

const checkoutData = z.object({ id: z.string(), client_reference_id: z.string().nullable() });

const invoiceData = z.object({
  id: z.string(),
  amount_due: z.number().int(),
  amount_paid: z.number().int(),
  currency: z.string(),
  billing_reason: z.string().nullable(),
  customer: reference.nullable(),
  parent: z
    .object({
      subscription_details: z
        .object({
          subscription: reference,
          metadata: z.object({ paymentId: z.string().optional(), subscriptionId: z.string().optional() }).nullable(),
        })
        .nullable(),
    })
    .nullable(),
  lines: z.object({ data: z.array(z.object({ period: z.object({ start: z.number(), end: z.number() }) })) }),
  status_transitions: z.object({ paid_at: z.number().nullable() }),
});

const subscriptionData = z.object({ id: z.string() });

const chargeData = z.object({ id: z.string(), payment_intent: reference.nullable(), refunded: z.boolean() });

const DATA = {
  "checkout.session.completed": checkoutData,
  "checkout.session.expired": checkoutData,
  "invoice.paid": invoiceData,
  "invoice.payment_failed": invoiceData,
  "customer.subscription.updated": subscriptionData,
  "customer.subscription.deleted": subscriptionData,
  "charge.refunded": chargeData,
};

function isHandled(type: string): type is keyof typeof DATA {
  return Object.hasOwn(DATA, type);
}

function readInvoice(event: ProviderEvent): PaymentNotice | null {
  const invoice = invoiceData.parse(event.data);
  const details = invoice.parent?.subscription_details;
  const { paymentId, subscriptionId } = details?.metadata ?? {};
  // Not created by this app, for example an invoice made by hand in Stripe.
  if (!details || !paymentId || !subscriptionId) return null;

  const charge = {
    providerPaymentId: invoice.id,
    providerSubscriptionId: details.subscription,
    paymentId,
    subscriptionId,
    isFirst: invoice.billing_reason === "subscription_create",
    currency: invoice.currency.toUpperCase(),
  };
  if (event.type === "invoice.payment_failed") return { ...charge, kind: "failed", amount: invoice.amount_due };

  // The invoice covers the period that ends last. Corrections for earlier periods can be on it too.
  const period = invoice.lines.data.map((line) => line.period).sort((a, b) => b.end - a.end)[0];
  if (!period) throw new Error("Stripe invoice without lines");
  return {
    ...charge,
    kind: "paid",
    amount: invoice.amount_paid,
    paidAt: invoice.status_transitions.paid_at === null ? new Date() : date(invoice.status_transitions.paid_at),
    period: { start: date(period.start), end: date(period.end) },
    customerId: invoice.customer,
  };
}

function readSubscription(subscription: Stripe.Subscription): PaymentNotice {
  const state = (() => {
    switch (subscription.status) {
      case "active":
      case "trialing":
        return "active";
      case "canceled":
      case "incomplete_expired":
        return subscription.cancellation_details?.reason === "payment_failed" ? "unpaid" : "canceled";
      default:
        return "overdue";
    }
  })();
  return {
    kind: "subscriptionChanged",
    providerSubscriptionId: subscription.id,
    state,
    cancelAtPeriodEnd: subscription.cancel_at_period_end || subscription.cancel_at !== null,
    endedAt: subscription.ended_at === null ? null : date(subscription.ended_at),
  };
}
