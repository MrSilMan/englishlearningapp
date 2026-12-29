import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";
import { COUNTRY_CODES, MARKETS } from "@/config/markets";
import { createProviders, findMethods } from "@/server/payments/registry";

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

describe("payment methods", () => {
  it.each(COUNTRY_CODES)("offers automatic card payments in %s, only in its own currency", (country) => {
    const providers = createProviders(env());
    const methods = findMethods(providers, country, MARKETS[country].currency);
    expect(methods.map(({ provider, support }) => [provider.id, support.method, support.renewalMode])).toEqual([
      ["STRIPE", "CARD", "AUTOMATIC"],
    ]);
    expect(findMethods(providers, country, "USD")).toEqual([]);
  });

  it("offers nothing without Stripe or with cards turned off", () => {
    const withoutStripe = env({ STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "" });
    const withoutCards = env({ CARD_PAYMENTS_ENABLED: "false" });
    for (const settings of [withoutStripe, withoutCards]) {
      expect(findMethods(createProviders(settings), "PT", "EUR")).toEqual([]);
    }
  });
});
