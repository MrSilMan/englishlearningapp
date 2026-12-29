import { getEnv, type Env } from "@/config/env";
import type { CountryCode } from "@/config/markets";
import type { PaymentProviderId } from "@/generated/prisma/enums";
import { getRedis } from "@/server/redis/client";
import { createMulticaixaMock } from "./multicaixa-mock";
import type { MethodSupport, PaymentProvider } from "./provider";
import { createStripeProvider } from "./stripe";

export type Providers = readonly PaymentProvider[];

/** The first provider and method that serve a country are the ones suggested to the student. */
export function createProviders(env: Env): Providers {
  const providers: PaymentProvider[] = [];

  // The production build fixes the first condition as false, so no variable can turn the mock on there.
  if (process.env.NODE_ENV !== "production" && env.MULTICAIXA_PROVIDER === "mock") {
    const callbackUrl = new URL("/api/webhooks/multicaixa", env.APP_URL).href;
    providers.push(createMulticaixaMock({ redis: getRedis, callbackUrl }));
  }

  const { STRIPE_SECRET_KEY: secretKey, STRIPE_WEBHOOK_SECRET: webhookSecret, PIX_IOF_PAID_BY: iof } = env;
  if (secretKey && webhookSecret) {
    providers.push(
      createStripeProvider({
        secretKey,
        webhookSecret,
        card: env.CARD_PAYMENTS_ENABLED,
        pix: env.PIX_ENABLED ? (env.PIX_AUTOMATIC_ENABLED ? "AUTOMATIC" : "MANUAL") : null,
        pixIof: iof === "none" ? undefined : iof,
        apiUrl: env.STRIPE_API_URL,
      }),
    );
  }
  return providers;
}

let cached: Providers | undefined;

export function getProviders(): Providers {
  cached ??= createProviders(getEnv());
  return cached;
}

export function findProvider(providers: Providers, id: PaymentProviderId): PaymentProvider | undefined {
  return providers.find((provider) => provider.id === id);
}

export type MethodOption = { provider: PaymentProvider; support: MethodSupport };

/** The ways a student can pay, best first. Empty when nothing is set up for that country and currency. */
export function findMethods(providers: Providers, country: CountryCode, currency: string): MethodOption[] {
  const options = providers.flatMap((provider) =>
    provider.methods
      .filter((support) => support.countries.includes(country) && support.currencies.includes(currency))
      .map((support) => ({ provider, support })),
  );
  return options.filter(({ support }, index) => index === options.findIndex((other) => other.support.method === support.method));
}

/**
 * The ways to pay one more period. A method that renews by itself is left out: it would start a new
 * period today, and the student would lose the days already paid.
 */
export function findRenewalMethods(providers: Providers, currency: string): MethodOption[] {
  return providers.flatMap((provider) =>
    provider.methods
      .filter((support) => support.renewalMode === "MANUAL" && support.currencies.includes(currency))
      .map((support) => ({ provider, support })),
  );
}
