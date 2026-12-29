import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/config/env";
import { COUNTRY_CODES, MARKETS, type CountryCode } from "@/config/markets";
import { createMulticaixaMock } from "@/server/payments/multicaixa-mock";
import { createProviders, findMethods, findRenewalMethods } from "@/server/payments/registry";
import { paymentChoiceSchema } from "@/server/services/checkout";

const env = (changes: Record<string, string> = {}) =>
  parseEnv({
    APP_URL: "http://localhost:3000",
    DATABASE_URL: "postgresql://localhost/db",
    REDIS_URL: "redis://localhost:6379",
    BETTER_AUTH_SECRET: "x".repeat(32),
    STRIPE_SECRET_KEY: "sk_test_abc",
    STRIPE_WEBHOOK_SECRET: "whsec_abc",
    ...changes,
  });

const methodsIn = (country: CountryCode, changes: Record<string, string> = {}, currency: string = MARKETS[country].currency) =>
  findMethods(createProviders(env(changes)), country, currency).map(({ provider, support }) =>
    [provider.id, support.method, support.renewalMode].join(" "),
  );

const CARD = "STRIPE CARD AUTOMATIC";
const everything = { PIX_ENABLED: "true", MULTICAIXA_PROVIDER: "mock" };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("payment methods", () => {
  it.each(COUNTRY_CODES)("offers only automatic card payments in %s by default, in its own currency", (country) => {
    expect(methodsIn(country)).toEqual([CARD]);
    expect(methodsIn(country, everything, "USD")).toEqual([]);
  });

  it("adds Multicaixa Express in Angola and Pix in Brazil, and nothing elsewhere", () => {
    expect(methodsIn("AO", everything)).toEqual(["MULTICAIXA_EXPRESS MULTICAIXA_EXPRESS MANUAL", CARD]);
    expect(methodsIn("BR", everything)).toEqual([CARD, "STRIPE PIX MANUAL"]);
    for (const country of COUNTRY_CODES.filter((code) => code !== "AO" && code !== "BR")) {
      expect(methodsIn(country, everything), country).toEqual([CARD]);
    }
  });

  it("never offers a method in another country's currency", () => {
    expect(methodsIn("AO", everything, "EUR")).toEqual([CARD]);
    expect(methodsIn("BR", everything, "EUR")).toEqual([CARD]);
  });

  it("renews Pix by itself only with Pix Automático", () => {
    expect(methodsIn("BR", { PIX_ENABLED: "true", PIX_AUTOMATIC_ENABLED: "true" })).toEqual([CARD, "STRIPE PIX AUTOMATIC"]);
  });

  it("renews only with methods that charge one period at a time", () => {
    const renewWith = (currency: string, changes = {}) =>
      findRenewalMethods(createProviders(env({ ...everything, ...changes })), currency).map(({ support }) => [support.method, support.renewalMode]);
    expect(renewWith("AOA")).toEqual([["MULTICAIXA_EXPRESS", "MANUAL"]]);
    expect(renewWith("BRL")).toEqual([["PIX", "MANUAL"]]);
    // Students who started before Pix Automático was turned on can still renew.
    expect(renewWith("BRL", { PIX_AUTOMATIC_ENABLED: "true" })).toEqual([["PIX", "MANUAL"]]);
    expect(renewWith("EUR")).toEqual([]);
  });

  it("can turn each method off", () => {
    expect(methodsIn("AO", { ...everything, CARD_PAYMENTS_ENABLED: "false" })).toEqual(["MULTICAIXA_EXPRESS MULTICAIXA_EXPRESS MANUAL"]);
    expect(methodsIn("BR", { ...everything, CARD_PAYMENTS_ENABLED: "false" })).toEqual(["STRIPE PIX MANUAL"]);
    expect(methodsIn("PT", { CARD_PAYMENTS_ENABLED: "false" })).toEqual([]);
    expect(methodsIn("PT", { STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "" })).toEqual([]);
  });

  it("says who pays the IOF tax, unless there is none", () => {
    const iof = (PIX_IOF_PAID_BY: string) =>
      findMethods(createProviders(env({ PIX_ENABLED: "true", PIX_IOF_PAID_BY })), "BR", "BRL").at(-1)?.support.iof;
    expect([iof(""), iof("business"), iof("none")]).toEqual(["student", "business", undefined]);
  });
});

describe("the Multicaixa Express mock", () => {
  it("does not exist in production, whatever the settings say", () => {
    const settings = env(everything);
    vi.stubEnv("NODE_ENV", "production");
    expect(createProviders(settings).map(({ id }) => id)).toEqual(["STRIPE"]);
    expect(() => createMulticaixaMock({ redis: () => expect.fail("Redis is not needed") })).toThrow("production");
  });
});

describe("the number that pays with Multicaixa Express", () => {
  const read = (contact: string | null, payerPhone = "", method = "MULTICAIXA_EXPRESS") =>
    paymentChoiceSchema(contact).safeParse({ method, payerPhone });

  it("is the contact phone unless another one is given", () => {
    expect(read("+244923456789").data).toEqual({ method: "MULTICAIXA_EXPRESS", payerPhone: "+244923456789" });
    expect(read("+351912345678", "912 000 000").data?.payerPhone).toBe("+244912000000");
    expect(read("+351912345678", "+244 912 000 000").data?.payerPhone).toBe("+244912000000");
  });

  it("must be Angolan", () => {
    for (const result of [read("+351912345678"), read("+244923456789", "+351 912 345 678"), read("+244923456789", "123")]) {
      expect(result.error?.issues).toMatchObject([{ path: ["payerPhone"], message: "angolanPhone" }]);
    }
  });

  it("is ignored for other methods, and when the contact phone is already wrong", () => {
    expect(read("+351912345678", "abc", "CARD").data).toEqual({ method: "CARD", payerPhone: null });
    expect(read("+351912345678", "", "").data).toEqual({ method: null, payerPhone: null });
    expect(read(null).success).toBe(true);
    expect(read("+351912345678", "", "BITCOIN").success).toBe(false);
  });
});
