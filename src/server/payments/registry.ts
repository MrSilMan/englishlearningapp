import { getEnv, type Env } from "@/config/env";
import type { CountryCode } from "@/config/markets";
import type { PaymentProviderId } from "@/generated/prisma/enums";
import type { MethodSupport, PaymentProvider } from "./provider";
import { createStripeProvider } from "./stripe";

export type Providers = readonly PaymentProvider[];

export function createProviders(env: Env): Providers {
  const { STRIPE_SECRET_KEY: secretKey, STRIPE_WEBHOOK_SECRET: webhookSecret } = env;
  if (!secretKey || !webhookSecret) return [];
  return [
    createStripeProvider({ secretKey, webhookSecret, card: env.CARD_PAYMENTS_ENABLED, apiUrl: env.STRIPE_API_URL }),
  ];
}

let cached: Providers | undefined;

export function getProviders(): Providers {
  cached ??= createProviders(getEnv());
  return cached;
}

export function findProvider(providers: Providers, id: PaymentProviderId): PaymentProvider | undefined {
  return providers.find((provider) => provider.id === id);
}

/** The ways a student can pay, best first. Empty when nothing is set up for that country and currency. */
export function findMethods(
  providers: Providers,
  country: CountryCode,
  currency: string,
): { provider: PaymentProvider; support: MethodSupport }[] {
  return providers.flatMap((provider) =>
    provider.methods
      .filter((support) => support.countries.includes(country) && support.currencies.includes(currency))
      .map((support) => ({ provider, support })),
  );
}
