import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import Stripe from "stripe";

export const FAKE_STRIPE_KEY = "sk_test_fake";
export const FAKE_WEBHOOK_SECRET = "whsec_fake";

type Params = Record<string, string>;
type Session = {
  id: string;
  status: "open" | "complete" | "expired";
  /** Exactly what the app sent, for example "line_items[0][price_data][currency]". */
  params: Params;
  subscription: string | null;
  /** Only for a single payment, such as Pix. */
  intent: Intent | null;
};
type Intent = { id: string; status: "processing" | "succeeded" | "requires_payment_method"; amount: number; paidAt: number };
type Subscription = {
  id: string;
  status: string;
  customer: string;
  metadata: Params;
  amount: number;
  currency: string;
  months: number;
  periodStart: number;
  periodEnd: number;
  cancel_at_period_end: boolean;
  ended_at: number | null;
  reason: string | null;
  latestInvoice: string;
};
export type FakeEvent = { id: string; type: string; body: string; signature: string };

const newId = (prefix: string) => `${prefix}_${randomBytes(12).toString("hex")}`;
const seconds = (date = new Date()) => Math.floor(date.getTime() / 1000);

function addMonths(start: number, months: number): number {
  const date = new Date(start * 1000);
  date.setUTCMonth(date.getUTCMonth() + months);
  return seconds(date);
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    readonly code: string,
  ) {
    super(code);
  }
}

/**
 * The small part of Stripe this app uses, over real HTTP and with real signatures.
 * It is only for tests: the app accepts it only on this computer and only with a test key.
 */
export class FakeStripe {
  readonly sessions = new Map<string, Session>();
  readonly subscriptions = new Map<string, Subscription>();
  /** The next request to an address that starts with this text fails, as if Stripe were down. */
  failNext: string | null = null;
  readonly requests: string[] = [];
  private readonly invoices = new Map<string, { intent: string; status: Intent["status"]; body: object }>();
  private readonly answers = new Map<string, { body: string; session: Session }>();
  private readonly server = createServer((request, response) => void this.handle(request, response));

  constructor(private readonly deliver: (events: FakeEvent[]) => Promise<void> = async () => {}) {}

  listen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject).listen(port, "127.0.0.1", resolve);
    });
  }

  close(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  // --- What happens at Stripe. Each one returns the messages Stripe would send.

  pay(sessionId: string, { paidAt = new Date(), amount }: { paidAt?: Date; amount?: number } = {}): FakeEvent[] {
    const session = this.get(this.sessions, sessionId);
    if (session.status !== "open") throw new Error(`Checkout is ${session.status}`);
    if (session.params.mode === "payment") {
      const completed = this.useCode(sessionId, { paidAt, amount });
      return [completed, this.settle(sessionId, true)];
    }
    const { params } = session;
    const line = (name: string) => params[`line_items[0][price_data]${name}`] ?? "";
    const months = Number(line("[recurring][interval_count]")) * (line("[recurring][interval]") === "year" ? 12 : 1);
    const subscription: Subscription = {
      id: newId("sub"),
      status: "active",
      customer: newId("cus"),
      metadata: metadataOf(params, "subscription_data[metadata]"),
      amount: amount ?? Number(line("[unit_amount]")),
      currency: line("[currency]"),
      months,
      periodStart: seconds(paidAt),
      periodEnd: addMonths(seconds(paidAt), months),
      cancel_at_period_end: false,
      ended_at: null,
      reason: null,
      latestInvoice: newId("in"),
    };
    this.subscriptions.set(subscription.id, subscription);
    session.status = "complete";
    session.subscription = subscription.id;
    return [
      this.event("checkout.session.completed", this.describeSession(session)),
      this.invoice(subscription, "invoice.paid", "subscription_create", subscription.latestInvoice),
    ];
  }

  /** The student leaves the page with a Pix code. The bank has not confirmed anything yet. */
  useCode(sessionId: string, { paidAt = new Date(), amount }: { paidAt?: Date; amount?: number } = {}): FakeEvent {
    const session = this.get(this.sessions, sessionId);
    if (session.status !== "open") throw new Error(`Checkout is ${session.status}`);
    const price = Number(session.params["line_items[0][price_data][unit_amount]"]);
    session.status = "complete";
    session.intent = { id: newId("pi"), status: "processing", amount: amount ?? price, paidAt: seconds(paidAt) };
    return this.event("checkout.session.completed", this.describeSession(session));
  }

  /** The bank confirms the Pix, or its code expires. */
  settle(sessionId: string, paid: boolean): FakeEvent {
    const session = this.get(this.sessions, sessionId);
    if (!session.intent) throw new Error("Nobody has used the Pix code");
    session.intent.status = paid ? "succeeded" : "requires_payment_method";
    const type = paid ? "checkout.session.async_payment_succeeded" : "checkout.session.async_payment_failed";
    return this.event(type, this.describeSession(session));
  }

  expire(sessionId: string): FakeEvent[] {
    const session = this.get(this.sessions, sessionId);
    if (session.status !== "open") throw new ApiError(400, "invalid_request_error", "session_not_open");
    session.status = "expired";
    return [this.event("checkout.session.expired", this.describeSession(session))];
  }

  /** The next period is charged. The same `invoiceId` means a new attempt at the same charge. */
  renew(
    id: string,
    { paid = true, invoiceId = newId("in"), amount, processing = false }: { paid?: boolean; invoiceId?: string; amount?: number; processing?: boolean } = {},
  ) {
    const subscription = this.get(this.subscriptions, id);
    subscription.latestInvoice = invoiceId;
    const start = subscription.periodEnd;
    const period = { ...subscription, periodStart: start, periodEnd: addMonths(start, subscription.months) };
    if (amount !== undefined) period.amount = amount;
    subscription.status = paid ? "active" : "past_due";
    if (paid) Object.assign(subscription, { periodStart: period.periodStart, periodEnd: period.periodEnd });
    const type = paid ? "invoice.paid" : "invoice.payment_failed";
    const invoice = this.invoice(period, type, "subscription_cycle", invoiceId);
    // Pix Automático: the charge was sent to the bank, which can take days to answer.
    if (processing) this.get(this.invoices, invoiceId).status = "processing";
    return {
      invoiceId,
      invoice,
      updated: this.subscriptionEvent(subscription, "customer.subscription.updated"),
    };
  }

  /** The student pays a refused charge on Stripe's own page. */
  payInvoice(invoiceId: string): FakeEvent[] {
    const subscription = [...this.subscriptions.values()].find(({ latestInvoice }) => latestInvoice === invoiceId);
    if (!subscription || subscription.status !== "past_due") throw new Error("Nothing to pay");
    const { invoice, updated } = this.renew(subscription.id, { invoiceId });
    return [invoice, updated];
  }

  change(id: string, change: Partial<Subscription>): FakeEvent {
    const subscription = Object.assign(this.get(this.subscriptions, id), change);
    const ended = subscription.status === "canceled";
    return this.subscriptionEvent(subscription, ended ? "customer.subscription.deleted" : "customer.subscription.updated");
  }

  /** `id` is the invoice of a subscription, or the payment intent of a single payment. */
  refund(id: string, refunded = true): FakeEvent {
    const intent = this.invoices.get(id)?.intent ?? id;
    return this.event("charge.refunded", {
      id: newId("ch"),
      object: "charge",
      payment_intent: intent,
      refunded,
      billing_details: { email: "private@example.com", name: "Private Person" },
    });
  }

  event(type: string, object: object): FakeEvent {
    const id = newId("evt");
    const body = JSON.stringify({ id, object: "event", type, created: seconds(), livemode: false, data: { object } });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret: FAKE_WEBHOOK_SECRET });
    return { id, type, body, signature };
  }

  // --- The shapes Stripe sends, with the personal details it includes.

  private describeSession({ id, status, params, subscription, intent }: Session, expand = false) {
    const { origin } = this;
    const saved = subscription && this.subscriptions.get(subscription);
    const invoice = saved ? saved.latestInvoice : null;
    const isPaid = intent ? intent.status === "succeeded" : status === "complete";
    return {
      id,
      object: "checkout.session",
      status,
      mode: params.mode,
      client_reference_id: params.client_reference_id ?? null,
      customer_email: params.customer_email ?? null,
      customer_details: { email: params.customer_email, name: "Private Person", phone: "+244923000000" },
      payment_status: isPaid ? "paid" : "unpaid",
      payment_intent: expand && intent ? { ...intent, latest_charge: { id: "ch_1", created: intent.paidAt } } : (intent?.id ?? null),
      invoice: expand && invoice ? this.get(this.invoices, invoice).body : invoice,
      amount_subtotal: intent?.amount ?? Number(params["line_items[0][price_data][unit_amount]"]),
      currency: params["line_items[0][price_data][currency]"],
      customer: saved ? saved.customer : null,
      subscription,
      success_url: params.success_url,
      cancel_url: params.cancel_url,
      url: status === "open" ? `${origin}/pay/${id}` : null,
    };
  }

  private invoice(subscription: Subscription, type: string, billingReason: string, id: string): FakeEvent {
    const isPaid = type === "invoice.paid";
    const body = {
      id,
      object: "invoice",
      status: isPaid ? "paid" : "open",
      hosted_invoice_url: `${this.origin}/invoice/${id}`,
      amount_due: subscription.amount,
      amount_paid: isPaid ? subscription.amount : 0,
      currency: subscription.currency,
      billing_reason: billingReason,
      customer: subscription.customer,
      customer_email: "private@example.com",
      customer_name: "Private Person",
      parent: {
        type: "subscription_details",
        subscription_details: { subscription: subscription.id, metadata: subscription.metadata },
      },
      lines: {
        object: "list",
        data: [{ id: newId("il"), period: { start: subscription.periodStart, end: subscription.periodEnd } }],
      },
      status_transitions: { paid_at: isPaid ? subscription.periodStart : null },
    };
    const status = isPaid ? "succeeded" : "requires_payment_method";
    this.invoices.set(id, { intent: this.invoices.get(id)?.intent ?? newId("pi"), status, body });
    return this.event(type, body);
  }

  private subscriptionEvent(subscription: Subscription, type: string): FakeEvent {
    return this.event(type, describeSubscription(subscription));
  }

  // --- The API

  private get origin(): string {
    const address = this.server.address();
    return `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  }

  private get<T>(items: Map<string, T>, id: string): T {
    const item = items.get(id);
    if (!item) throw new ApiError(404, "invalid_request_error", "resource_missing");
    return item;
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? "/", this.origin);
    const route = `${request.method} ${url.pathname}`;
    this.requests.push(route);
    let body = "";
    for await (const chunk of request) body += String(chunk);

    const send = (status: number, content: object) => {
      // Stripe-Should-Retry stops the library from trying again, so tests see the first failure.
      response.writeHead(status, { "Content-Type": "application/json", "Stripe-Should-Retry": "false" });
      response.end(JSON.stringify(content));
    };
    try {
      if (url.pathname.startsWith("/pay/")) return await this.payPage(url.pathname.slice(5), request, response);
      if (url.pathname.startsWith("/invoice/")) return await this.invoicePage(url.pathname.slice(9), request, response);
      if (request.headers.authorization !== `Bearer ${FAKE_STRIPE_KEY}`) {
        throw new ApiError(401, "invalid_request_error", "api_key_missing");
      }
      if (this.failNext && url.pathname.startsWith(this.failNext)) {
        this.failNext = null;
        throw new ApiError(500, "api_error", "stripe_is_down");
      }
      send(200, await this.answer(route, url, body, String(request.headers["idempotency-key"] ?? "")));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      send(error.status, { error: { type: error.type, code: error.code, message: error.code } });
    }
  }

  private async answer(route: string, url: URL, body: string, idempotencyKey: string): Promise<object> {
    const [, resource, id, action] = /^\w+ \/v1\/(checkout\/sessions|subscriptions|invoice_payments)(?:\/([\w-]+))?(?:\/(\w+))?$/.exec(route) ?? [];
    const method = route.split(" ")[0];

    if (resource === "checkout/sessions" && method === "POST" && !id) {
      const before = this.answers.get(idempotencyKey);
      if (before && before.body !== body) throw new ApiError(400, "idempotency_error", "idempotency_key_in_use");
      if (before) return this.describeSession(before.session);
      const params = Object.fromEntries(new URLSearchParams(body));
      const lifetime = Number(params.expires_at) - seconds();
      if (lifetime < 30 * 60 || lifetime > 24 * 60 * 60) throw new ApiError(400, "invalid_request_error", "expires_at_invalid");
      const session: Session = { id: newId("cs_test"), status: "open", params, subscription: null, intent: null };
      this.sessions.set(session.id, session);
      this.answers.set(idempotencyKey, { body, session });
      return this.describeSession(session);
    }
    if (resource === "checkout/sessions" && id) {
      if (action === "expire") await this.deliver(this.expire(id));
      return this.describeSession(this.get(this.sessions, id), url.searchParams.has("expand[0]"));
    }
    if (resource === "subscriptions" && id) {
      const subscription = this.get(this.subscriptions, id);
      if (method === "DELETE") {
        if (subscription.status === "canceled") throw new ApiError(404, "invalid_request_error", "resource_missing");
        await this.deliver([this.change(id, { status: "canceled", ended_at: seconds(), reason: "cancellation_requested" })]);
      }
      if (method === "POST") {
        const cancel = new URLSearchParams(body).get("cancel_at_period_end");
        if (subscription.status === "canceled" || cancel === null) throw new ApiError(400, "invalid_request_error", "parameter_invalid");
        await this.deliver([this.change(id, { cancel_at_period_end: cancel === "true" })]);
      }
      const described = describeSubscription(subscription);
      if (!url.searchParams.has("expand[0]")) return described;
      return { ...described, latest_invoice: this.get(this.invoices, subscription.latestInvoice).body };
    }
    if (resource === "invoice_payments") {
      const byIntent = url.searchParams.get("payment[payment_intent]");
      const byInvoice = url.searchParams.get("invoice");
      const data = [...this.invoices]
        .filter(([id, { intent }]) => (byInvoice ? id === byInvoice : intent === byIntent))
        .map(([invoice, { intent, status }]) => ({
          invoice,
          payment: { type: "payment_intent", payment_intent: url.searchParams.has("expand[0]") ? { id: intent, status } : intent },
        }));
      return { object: "list", data, has_more: false, url: "/v1/invoice_payments" };
    }
    throw new ApiError(404, "invalid_request_error", "url_invalid");
  }

  /** Stands in for the page of an overdue charge. */
  private async invoicePage(id: string, request: IncomingMessage, response: ServerResponse) {
    const isPost = request.method === "POST";
    if (isPost) await this.deliver(this.payInvoice(id));
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
<html lang="pt"><meta name="viewport" content="width=device-width"><title>Fatura de teste</title>
<h1>${isPost ? "Fatura paga" : "Fatura de teste"}</h1>${isPost ? "" : `<form method="post"><button>Pagar</button></form>`}</html>`);
  }

  /** Stands in for the page where the student types the card or sees the Pix code. */
  private async payPage(id: string, request: IncomingMessage, response: ServerResponse) {
    const { params } = this.get(this.sessions, id);
    const method = params["allowed_payment_method_types[0]"];
    if (request.method === "POST") {
      const letsExpire = new URL(request.url ?? "/", this.origin).searchParams.has("expirar");
      await this.deliver(letsExpire ? [this.useCode(id), this.settle(id, false)] : this.pay(id));
      response.writeHead(303, { Location: (params.success_url ?? "").replace("{CHECKOUT_SESSION_ID}", id) }).end();
      return;
    }
    const line = (name: string) => params[`line_items[0][price_data]${name}`] ?? "";
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
<html lang="pt"><meta name="viewport" content="width=device-width"><title>Stripe de teste</title>
<h1>Stripe de teste</h1><p>${line("[product_data][name]")}</p>
<p>${Number(line("[unit_amount]")) / 100} ${line("[currency]").toUpperCase()}</p><p>${params.customer_email}</p>
<p>Método: ${method}</p><form method="post"><button>Pagar</button></form>
${method === "pix" ? `<form method="post" action="?expirar"><button>Deixar o código expirar</button></form>` : ""}<a href="${params.cancel_url}">Voltar</a></html>`);
  }
}

function describeSubscription({ id, status, customer, metadata, cancel_at_period_end, ended_at, reason, latestInvoice }: Subscription) {
  return {
    id,
    object: "subscription",
    status,
    customer,
    metadata,
    cancel_at: null,
    cancel_at_period_end,
    ended_at,
    cancellation_details: { reason },
    latest_invoice: latestInvoice,
  };
}

function metadataOf(params: Params, prefix: string): Params {
  return Object.fromEntries(
    Object.entries(params)
      .filter(([key]) => key.startsWith(`${prefix}[`))
      .map(([key, value]) => [key.slice(prefix.length + 1, -1), value]),
  );
}
