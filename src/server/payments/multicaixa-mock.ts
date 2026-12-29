import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Redis } from "ioredis";
import { z } from "zod";
import { logger } from "@/server/logging/logger";
import type { Checkout, PaymentNotice, PaymentProvider } from "./provider";

/*
 * Stands in for the Multicaixa Express gateway until its official documentation is available.
 * Nothing here describes the real gateway: the messages, the signature and the times are made up.
 * The real adapter will be another file with the same `PaymentProvider` interface.
 */

const OUTCOMES = ["approved", "rejected", "timedOut"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** The last digit of the phone number chooses what happens. Any other digit approves the payment. */
const SCENARIOS: Record<string, { outcome: Outcome; copies: number }> = {
  "1": { outcome: "rejected", copies: 1 },
  "2": { outcome: "timedOut", copies: 1 },
  "3": { outcome: "approved", copies: 2 },
};
const APPROVED = { outcome: "approved", copies: 1 } as const;

const MINUTES_TO_PAY = 5;
const ANSWER_AFTER_MS = 4000;
const KEEP_SECONDS = 24 * 60 * 60;
/** Not a secret: this provider does not exist in production. */
const SIGNING_KEY = "multicaixa-mock";
const SIGNATURE_HEADER = "x-mock-signature";

const requestSchema = z.object({
  paymentId: z.string(),
  amount: z.coerce.number().int(),
  currency: z.string(),
  phone: z.string(),
  expiresAt: z.coerce.date(),
});
const decisionSchema = z.object({
  id: z.string(),
  outcome: z.enum(OUTCOMES),
  transactionId: z.string(),
  decidedAt: z.string(),
});
/** What is kept from a callback. The phone number in it is dropped. */
const callbackSchema = requestSchema.omit({ phone: true, expiresAt: true }).extend(decisionSchema.shape);

export type MockCallback = { body: string; headers: Record<string, string> };
export type MulticaixaMock = PaymentProvider & {
  /** What the student does in the app, or fails to do in time. The first decision is final. */
  decide(reference: string, outcome: Outcome): Promise<MockCallback>;
};

type MockOptions = {
  /** Kept in Redis, so the worker sees the same payments as the app. */
  redis: () => Redis;
  /** Where to send the answers. Without it, nothing happens until `decide` is called. */
  callbackUrl?: string;
};

export function createMulticaixaMock({ redis, callbackUrl }: MockOptions): MulticaixaMock {
  if (process.env.NODE_ENV === "production") throw new Error("The Multicaixa Express mock cannot run in production");

  const keyOf = (name: string) => `multicaixa-mock:${name}`;

  async function read(reference: string) {
    const { decision, ...request } = await redis().hgetall(keyOf(reference));
    return {
      request: requestSchema.parse(request),
      decision: decision ? decisionSchema.parse(JSON.parse(decision)) : null,
    };
  }

  async function decide(reference: string, outcome: Outcome) {
    const decision = { id: randomUUID(), outcome, transactionId: randomUUID(), decidedAt: new Date().toISOString() };
    await redis().hsetnx(keyOf(reference), "decision", JSON.stringify(decision));
    const saved = await read(reference);
    return { request: saved.request, decision: saved.decision ?? decision };
  }

  async function decideAndSign(reference: string, outcome: Outcome): Promise<MockCallback> {
    const { request, decision } = await decide(reference, outcome);
    const body = JSON.stringify({ ...request, ...decision });
    return { body, headers: { "Content-Type": "application/json", [SIGNATURE_HEADER]: sign(body) } };
  }

  /** Answers like a student would, a few seconds later. */
  function answerLater(url: string, reference: string, phone: string) {
    const { outcome, copies } = SCENARIOS[phone.at(-1) ?? ""] ?? APPROVED;
    const answer = async () => {
      const callback = await decideAndSign(reference, outcome);
      for (let copy = 0; copy < copies; copy++) await fetch(url, { method: "POST", ...callback });
    };
    setTimeout(() => {
      answer().catch((error: unknown) => logger.warn("The Multicaixa mock could not send its answer", { error }));
    }, ANSWER_AFTER_MS).unref();
  }

  const getCheckout = async (reference: string) => toCheckout(reference, await read(reference));

  return {
    id: "MULTICAIXA_EXPRESS",
    methods: [
      {
        method: "MULTICAIXA_EXPRESS",
        countries: ["AO"],
        currencies: ["AOA"],
        renewalMode: "MANUAL",
        refunds: false,
        minutesToPay: MINUTES_TO_PAY,
        needsPhone: true,
      },
    ],
    decide: decideAndSign,

    async startCheckout({ paymentId, amount, currency, payerPhone, expiresAt }) {
      if (!payerPhone) throw new Error("Multicaixa Express needs a phone number");
      const reference = `mock_${randomBytes(24).toString("base64url")}`;
      const request = { paymentId, amount, currency, phone: payerPhone, expiresAt: expiresAt.toISOString() };
      await redis().hset(keyOf(reference), request);
      await redis().expire(keyOf(reference), KEEP_SECONDS);
      // The same payment asked twice gives the first request, so the student gets one notification.
      const isNew = await redis().set(keyOf(`payment:${paymentId}`), reference, "EX", KEEP_SECONDS, "NX");
      if (!isNew) return getCheckout((await redis().get(keyOf(`payment:${paymentId}`))) ?? reference);
      if (callbackUrl) answerLater(callbackUrl, reference, payerPhone);
      return getCheckout(reference);
    },

    getCheckout,

    async closeCheckout(reference) {
      return toCheckout(reference, await decide(reference, "timedOut"));
    },

    async checkPayment(reference) {
      const { request, decision } = await read(reference);
      if (decision) return toNotice({ ...request, ...decision });
      if (request.expiresAt > new Date()) return null;
      const expired = await decide(reference, "timedOut");
      return toNotice({ ...expired.request, ...expired.decision });
    },

    stopRenewing: neverRenews,
    getOverduePage: neverRenews,
    cancelSubscription: neverRenews,

    readWebhook(rawBody, headers) {
      const expected = Buffer.from(sign(rawBody));
      const received = Buffer.from(headers.get(SIGNATURE_HEADER) ?? "");
      if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
      const data = callbackSchema.parse(JSON.parse(rawBody));
      return { event: { id: data.id, type: `payment.${data.outcome}`, occurredAt: new Date(data.decidedAt), data } };
    },

    readNotice(event) {
      return Promise.resolve(toNotice(callbackSchema.parse(event.data)));
    },
  };
}

const neverRenews = () => Promise.reject(new Error("Multicaixa Express payments do not renew by themselves"));

const sign = (body: string) => createHmac("sha256", SIGNING_KEY).update(body).digest("hex");

type Saved = { request: z.output<typeof requestSchema>; decision: z.output<typeof decisionSchema> | null };

function toCheckout(reference: string, { request, decision }: Saved): Checkout {
  const state = !decision ? "open" : decision.outcome === "approved" ? "complete" : "expired";
  return { reference, state, url: null, payer: request.phone };
}

function toNotice(callback: z.output<typeof callbackSchema>): PaymentNotice {
  const { paymentId, outcome, transactionId, amount, currency, decidedAt } = callback;
  switch (outcome) {
    case "rejected":
      return { kind: "checkoutClosed", paymentId, status: "FAILED", failureCode: "rejected" };
    case "timedOut":
      return { kind: "checkoutClosed", paymentId, status: "EXPIRED" };
    case "approved":
      return {
        kind: "paid",
        paymentId,
        providerPaymentId: transactionId,
        isFirst: true,
        amount,
        currency,
        paidAt: new Date(decidedAt),
        customerId: null,
        renewal: null,
      };
  }
}
