import { randomInt } from "node:crypto";
import { POST } from "@/app/api/webhooks/stripe/route";
import { localeForCountry, type CountryCode } from "@/config/markets";
import type { PaymentMethod } from "@/generated/prisma/enums";
import { getDb } from "@/server/db/client";
import { hashToken } from "@/server/links/token";
import { getProviders, type Providers } from "@/server/payments/registry";
import { startCheckout } from "@/server/services/checkout";
import { confirmJoin } from "@/server/services/join";
import { createLink, linkSchema } from "@/server/services/links";
import { studentSchema } from "@/server/services/students";
import type { FakeEvent } from "../fake-stripe/fake-stripe";
import { createGroupRow } from "./factories";

const db = getDb();

export const PHONES: Record<string, () => string> = {
  AO: () => `9${randomInt(1e7, 1e8)}`,
  BR: () => `119${randomInt(1e7, 1e8)}`,
  PT: () => `91${randomInt(1e6, 1e7)}`,
};
export const person = (changes: { country?: CountryCode; phone?: string; email?: string; name?: string } = {}) => {
  const country = changes.country ?? "AO";
  return studentSchema.parse({ name: "Ana Silva", email: "ana@example.com", country, phone: PHONES[country]!(), ...changes });
};

/** A group with a WhatsApp invite, and a monthly plan with a price for each currency. */
export async function createSale() {
  const group = await createGroupRow({ whatsappInviteUrl: "https://chat.whatsapp.com/abc" });
  const prices = [
    { country: null, currency: "EUR", amount: 2500 },
    { country: "AO", currency: "AOA", amount: 2_000_000 },
    { country: "BR", currency: "BRL", amount: 12_000 },
  ];
  const plan = await db.plan.create({ data: { name: "Plano mensal", prices: { create: prices } } });
  return { groupId: group.id, planId: plan.id };
}

export async function createJoinLink(actor: string, ids: { groupId: string; planId: string }) {
  const expiresOn = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const input = { ...ids, name: "", country: "", phone: "", customAmount: "", customCurrency: "", expiresOn };
  const result = await createLink(db, actor, linkSchema("Africa/Luanda").parse(input));
  if (!result.ok) throw new Error(JSON.stringify(result));
  return { id: result.link.id, tokenHash: hashToken(result.link.token) };
}
export type Link = Awaited<ReturnType<typeof createJoinLink>>;

export const urls = {
  statusUrl: (reference: string) => `http://localhost:3000/join/x/pagamento?sessao=${reference}`,
  cancelUrl: "http://localhost:3000/join/x",
};

type Choice = { method?: PaymentMethod; payerPhone?: string; providers?: Providers };

/** What the join form does: confirm the details, then open the checkout. Pays by card unless told otherwise. */
export async function checkOut(link: Link, details = person(), choice: Choice = {}) {
  const confirmed = await confirmJoin(db, link.tokenHash, details);
  if (!confirmed.ok) throw new Error(confirmed.error);
  const { linkId, studentId } = confirmed;
  const { method = "CARD", payerPhone = null, providers = getProviders() } = choice;
  const { country, email } = details;
  const request = { linkId, studentId, country, locale: localeForCountry(country), email, method, payerPhone, ...urls };
  const checkout = await startCheckout(db, providers, request);
  if (!checkout.ok) throw new Error(checkout.error);
  const payment = await db.payment.findUniqueOrThrow({ where: { checkoutSessionId: checkout.reference } });
  return { ...checkout, studentId, request, paymentId: payment.id, subscriptionId: payment.subscriptionId };
}

export const send = ({ body, signature }: Pick<FakeEvent, "body" | "signature">) =>
  POST(new Request("http://localhost/api/webhooks/stripe", { method: "POST", body, headers: { "stripe-signature": signature } }));

export const resultOf = async (answer: Response) => ((await answer.json()) as { result: string }).result;

export async function deliver(...events: FakeEvent[]) {
  const results = [];
  for (const event of events) results.push(await resultOf(await send(event)));
  return results;
}

export const paymentRow = (id: string) => db.payment.findUniqueOrThrow({ where: { id } });
export const subscriptionRow = (id: string) => db.subscription.findUniqueOrThrow({ where: { id } });
export const linkRow = (id: string) => db.paymentLink.findUniqueOrThrow({ where: { id } });
export const studentRow = (id: string) => db.student.findUniqueOrThrow({ where: { id } });
