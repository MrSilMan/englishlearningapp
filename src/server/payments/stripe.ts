import Stripe from "stripe";
import { z } from "zod";
import { COUNTRY_CODES, MARKETS } from "@/config/markets";
import type { PlanInterval, RenewalMode } from "@/generated/prisma/enums";
import type { Checkout, CheckoutInput, MethodSupport, PaymentNotice, PaymentProvider } from "./provider";

type StripeOptions = {
  secretKey: string;
  webhookSecret: string;
  card: boolean;
  /** MANUAL is a single Pix each period. AUTOMATIC is Pix Automático. */
  pix: RenewalMode | null;
  pixIof?: "student" | "business";
  /** A fake Stripe for tests. See `STRIPE_API_URL`. */
  apiUrl?: string;
};

type Recurring = Stripe.Checkout.SessionCreateParams.LineItem.PriceData.Recurring;
type MethodOptions = Stripe.Checkout.SessionCreateParams.PaymentMethodOptions;

/** Stripe accepts from 30 minutes to 24 hours. This is long enough to find a card. */
const CHECKOUT_MINUTES = 60;
const PIX_CODE_SECONDS = 30 * 60;

const RECURRING: Record<PlanInterval, Recurring> = {
  MONTH: { interval: "month", interval_count: 1 },
  QUARTER: { interval: "month", interval_count: 3 },
  YEAR: { interval: "year", interval_count: 1 },
};
const PIX_SCHEDULE = { MONTH: "monthly", QUARTER: "quarterly", YEAR: "yearly" } as const;

export function createStripeProvider(options: StripeOptions): PaymentProvider {
  const { secretKey, webhookSecret, card, pix, pixIof, apiUrl } = options;
  const api = apiUrl ? new URL(apiUrl) : null;
  const stripe = new Stripe(secretKey, {
    timeout: 15_000,
    maxNetworkRetries: 2,
    telemetry: false,
    ...(api && { protocol: "http", host: api.hostname, port: api.port }),
  });

  const shared = { refunds: true, minutesToPay: CHECKOUT_MINUTES };
  const methods: MethodSupport[] = [];
  if (card) {
    methods.push({
      ...shared,
      method: "CARD",
      countries: COUNTRY_CODES,
      currencies: [...new Set(COUNTRY_CODES.map((code) => MARKETS[code].currency))],
      renewalMode: "AUTOMATIC",
    });
  }
  if (pix) {
    const support = { ...shared, method: "PIX", countries: ["BR"], currencies: ["BRL"], iof: pixIof } as const;
    methods.push({ ...support, renewalMode: pix });
    // Students who started before Pix Automático was turned on keep paying each period.
    if (pix === "AUTOMATIC") methods.push({ ...support, renewalMode: "MANUAL" });
  }

  function pixOptions({ amount, interval, renewalMode }: CheckoutInput): MethodOptions {
    const iof = pixIof && { amount_includes_iof: pixIof === "business" ? ("always" as const) : ("never" as const) };
    if (renewalMode === "MANUAL") return { pix: { ...iof, expires_after_seconds: PIX_CODE_SECONDS } };
    // The student authorises exactly this price. Without it, Stripe asks for permission to charge more.
    return { pix: { mandate_options: { ...iof, amount, amount_type: "maximum", payment_schedule: PIX_SCHEDULE[interval] } } };
  }

  const getCheckout = async (reference: string) => toCheckout(await stripe.checkout.sessions.retrieve(reference));

  return {
    id: "STRIPE",
    methods,

    async startCheckout(input: CheckoutInput) {
      const { paymentId, subscriptionId } = input;
      const metadata = { paymentId, subscriptionId };
      const isPix = input.method === "PIX";
      const renews = input.renewalMode === "AUTOMATIC";
      const session = await stripe.checkout.sessions.create(
        {
          mode: renews ? "subscription" : "payment",
          allowed_payment_method_types: [isPix ? "pix" : "card"],
          ...(isPix && { payment_method_options: pixOptions(input) }),
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: input.currency.toLowerCase(),
                unit_amount: input.amount,
                ...(renews && { recurring: RECURRING[input.interval] }),
                product_data: { name: input.description },
              },
            },
          ],
          // The student pays the agreed amount in the agreed currency. Stripe must not convert it.
          adaptive_pricing: { enabled: false },
          // The email typed now. Reusing the Stripe customer could show a visitor someone else's details.
          ...(input.email && { customer_email: input.email }),
          client_reference_id: paymentId,
          ...(renews ? { subscription_data: { metadata } } : { payment_intent_data: { metadata } }),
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

    async checkPayment(reference) {
      const session = await stripe.checkout.sessions.retrieve(reference, {
        expand: ["invoice", "payment_intent.latest_charge"],
      });
      const { client_reference_id: paymentId, status, mode, invoice, payment_intent: intent } = session;
      if (!paymentId) return null;
      if (status === "expired") return { kind: "checkoutClosed", paymentId, status: "EXPIRED" };
      if (status !== "complete") return null;
      if (mode === "subscription") {
        const isPaid = invoice && typeof invoice !== "string" && invoice.status === "paid";
        return isPaid ? readInvoice("invoice.paid", invoiceData.parse(invoice)) : null;
      }
      if (!intent || typeof intent === "string") return null;
      if (session.payment_status === "paid") {
        const charge = intent.latest_charge;
        const paidAt = charge && typeof charge !== "string" ? date(charge.created) : new Date();
        return readSinglePayment(checkoutData.parse(session), paidAt);
      }
      const isOver = intent.status === "canceled" || intent.status === "requires_payment_method";
      return isOver ? { kind: "checkoutClosed", paymentId, status: "EXPIRED" } : null;
    },

    async stopRenewing(reference) {
      await stripe.subscriptions.update(reference, { cancel_at_period_end: true });
    },

    async getOverduePage(reference) {
      const { latest_invoice: invoice } = await stripe.subscriptions.retrieve(reference, { expand: ["latest_invoice"] });
      if (!invoice || typeof invoice === "string" || invoice.status !== "open") return null;
      return invoice.hosted_invoice_url ?? null;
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
      if (!schema) return { event: null };
      const data = schema.parse(event.data.object);
      return { event: { id: event.id, type: event.type, occurredAt: date(event.created), data } };
    },

    async readNotice(event) {
      if (!isHandled(event.type)) return null;
      switch (event.type) {
        case "checkout.session.completed":
        case "checkout.session.async_payment_succeeded": {
          const session = checkoutData.parse(event.data);
          const { client_reference_id: paymentId, mode, payment_status: status } = session;
          if (!paymentId) return null;
          // A subscription is confirmed by its invoice, which also says which period was paid.
          if (mode === "payment" && status === "paid") return readSinglePayment(session, event.occurredAt);
          return { kind: "checkoutCompleted", paymentId };
        }
        case "checkout.session.async_payment_failed":
        case "checkout.session.expired": {
          const { client_reference_id: paymentId } = checkoutData.parse(event.data);
          return paymentId ? { kind: "checkoutClosed", paymentId, status: "EXPIRED" } : null;
        }
        case "invoice.paid":
        case "invoice.payment_failed":
          return readInvoice(event.type, invoiceData.parse(event.data));
        case "customer.subscription.updated":
        case "customer.subscription.deleted": {
          const { id } = subscriptionData.parse(event.data);
          const subscription = await stripe.subscriptions.retrieve(id);
          const notice = readSubscription(subscription);
          if (notice.state !== "overdue" || !subscription.latest_invoice) return notice;
          // Pix Automático can take a week to confirm. Until then the student is not late.
          const { data } = await stripe.invoicePayments.list({
            invoice: idOf(subscription.latest_invoice),
            expand: ["data.payment.payment_intent"],
          });
          const isProcessing = data.some(({ payment: { payment_intent: intent } }) =>
            typeof intent === "object" ? intent.status === "processing" : false,
          );
          return isProcessing ? { ...notice, state: "active" } : notice;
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
    payer: session.customer_email,
  };
}

const idOf = (value: string | { id: string }) => (typeof value === "string" ? value : value.id);
const date = (seconds: number) => new Date(seconds * 1000);

/*
 * What this app needs from each Stripe message. Zod drops everything else, so names, emails and
 * card details are never saved. These are also the events to choose when creating the webhook in Stripe.
 */
const reference = z.union([z.string(), z.object({ id: z.string() }).transform(({ id }) => id)]);

const checkoutData = z.object({
  id: z.string(),
  client_reference_id: z.string().nullable(),
  mode: z.string(),
  payment_status: z.string(),
  payment_intent: reference.nullable(),
  amount_subtotal: z.number().int().nullable(),
  currency: z.string().nullable(),
  customer: reference.nullable(),
});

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
          metadata: z.object({ paymentId: z.string().optional() }).nullable(),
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
  "checkout.session.async_payment_succeeded": checkoutData,
  "checkout.session.async_payment_failed": checkoutData,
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

/** A payment that does not renew, such as Pix. */
function readSinglePayment(session: z.output<typeof checkoutData>, paidAt: Date): PaymentNotice | null {
  const { client_reference_id: paymentId, payment_intent: intent, amount_subtotal: amount, currency } = session;
  if (!paymentId || !intent || amount === null || !currency) return null;
  return {
    kind: "paid",
    paymentId,
    providerPaymentId: intent,
    isFirst: true,
    // The agreed price, without the IOF tax that the bank may add. Stripe says "paid" only for the full amount.
    amount,
    currency: currency.toUpperCase(),
    paidAt,
    customerId: session.customer,
    renewal: null,
  };
}

function readInvoice(
  type: "invoice.paid" | "invoice.payment_failed",
  invoice: z.output<typeof invoiceData>,
): PaymentNotice | null {
  const details = invoice.parent?.subscription_details;
  const paymentId = details?.metadata?.paymentId;
  // Not created by this app, for example an invoice made by hand in Stripe.
  if (!details || !paymentId) return null;

  const { subscription: providerSubscriptionId } = details;
  const charge = {
    providerPaymentId: invoice.id,
    paymentId,
    isFirst: invoice.billing_reason === "subscription_create",
    currency: invoice.currency.toUpperCase(),
  };
  if (type === "invoice.payment_failed") {
    return { ...charge, kind: "failed", providerSubscriptionId, amount: invoice.amount_due };
  }

  // The invoice covers the period that ends last. Corrections for earlier periods can be on it too.
  const period = invoice.lines.data.map((line) => line.period).sort((a, b) => b.end - a.end)[0];
  if (!period) throw new Error("Stripe invoice without lines");
  return {
    ...charge,
    kind: "paid",
    amount: invoice.amount_paid,
    paidAt: invoice.status_transitions.paid_at === null ? new Date() : date(invoice.status_transitions.paid_at),
    customerId: invoice.customer,
    renewal: { providerSubscriptionId, start: date(period.start), end: date(period.end) },
  };
}

function readSubscription(subscription: Stripe.Subscription): Extract<PaymentNotice, { kind: "subscriptionChanged" }> {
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
