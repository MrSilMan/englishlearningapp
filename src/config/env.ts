import { z } from "zod";

/** Treats an empty variable (`KEY=`) as not set. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const LOCAL_HOSTS = ["localhost", "127.0.0.1"];

/** A switch such as `PIX_ENABLED=true`. An empty value means the default. */
const flag = (byDefault: boolean) =>
  z.preprocess((value) => (value === "" ? undefined : value), z.stringbool().default(byDefault));

const days = (byDefault: number, min: number) =>
  z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number().int().min(min).max(365).default(byDefault));

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_URL: z.url({ protocol: /^https?$/ }),
    LOG_LEVEL: optional(z.enum(["error", "warn", "info", "http", "debug"])),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    // Signs login sessions. Generate one with: openssl rand -base64 32
    BETTER_AUTH_SECRET: z.string().min(32),
    // Proxies in front of the app that append to X-Forwarded-For. 0 means none is trusted.
    TRUSTED_PROXY_HOPS: z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number().int().min(0).max(5).default(0)),
    SENTRY_DSN: optional(z.url()),
    SENTRY_ENVIRONMENT: optional(z.string()),
    SENTRY_RELEASE: optional(z.string()),
    // Without these two, the join page asks the student to continue on WhatsApp instead of paying.
    STRIPE_SECRET_KEY: optional(z.string().regex(/^(sk|rk)_(test|live)_/, "must start with sk_test_, sk_live_, rk_test_ or rk_live_")),
    STRIPE_WEBHOOK_SECRET: optional(z.string().startsWith("whsec_")),
    // Only for tests: a fake Stripe on this computer.
    STRIPE_API_URL: optional(z.url({ protocol: /^http$/ })),
    CARD_PAYMENTS_ENABLED: flag(true),
    // Brazil only. Pix Automático renews by itself; without it, students pay each period.
    PIX_ENABLED: flag(false),
    PIX_AUTOMATIC_ENABLED: flag(false),
    // Brazilian tax on payments to a Stripe account outside Brazil. "none" is for an account in Brazil.
    PIX_IOF_PAID_BY: z.preprocess((value) => (value === "" ? undefined : value), z.enum(["student", "business", "none"]).default("student")),
    // The real gateway is added here once its official documentation is available.
    MULTICAIXA_PROVIDER: optional(z.enum(["mock"])),
    // For students who pay each period. Both count from the due date.
    RENEWAL_GRACE_DAYS: days(3, 0),
    OVERDUE_EXPIRY_DAYS: days(30, 1),
    // Sends the student page's sign-in links. Without it, development saves emails to a folder.
    SMTP_URL: optional(z.url({ protocol: /^smtps?$/ })),
    EMAIL_FROM: optional(z.string().includes("@")),
  })
  .superRefine((env, context) => {
    const problem = (name: keyof typeof env, message: string) =>
      context.addIssue({ code: "custom", path: [name], message });

    if (env.STRIPE_SECRET_KEY && !env.STRIPE_WEBHOOK_SECRET) problem("STRIPE_WEBHOOK_SECRET", "is needed with STRIPE_SECRET_KEY");
    if (env.STRIPE_WEBHOOK_SECRET && !env.STRIPE_SECRET_KEY) problem("STRIPE_SECRET_KEY", "is needed with STRIPE_WEBHOOK_SECRET");
    // The mock confirms payments nobody made, so it never runs next to real money.
    if (env.MULTICAIXA_PROVIDER === "mock" && (env.NODE_ENV === "production" || env.STRIPE_SECRET_KEY?.includes("_live_"))) {
      problem("MULTICAIXA_PROVIDER", "the mock cannot be used in production or with a live Stripe key");
    }
    if (env.PIX_AUTOMATIC_ENABLED && !env.PIX_ENABLED) problem("PIX_AUTOMATIC_ENABLED", "needs PIX_ENABLED=true");
    if (env.OVERDUE_EXPIRY_DAYS <= env.RENEWAL_GRACE_DAYS) problem("OVERDUE_EXPIRY_DAYS", "must be more than RENEWAL_GRACE_DAYS");
    if (env.SMTP_URL && !env.EMAIL_FROM) problem("EMAIL_FROM", "is needed with SMTP_URL");
    if (env.STRIPE_API_URL) {
      // A real key must never be sent anywhere except Stripe.
      if (!LOCAL_HOSTS.includes(new URL(env.STRIPE_API_URL).hostname)) problem("STRIPE_API_URL", "must be on this computer");
      if (env.STRIPE_SECRET_KEY?.includes("_live_")) problem("STRIPE_API_URL", "cannot be used with a live key");
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Validates variables. Errors name the variable but never print its value. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid environment variables:\n${problems.join("\n")}`);
}

let cached: Env | undefined;

/** Read lazily so `next build` does not need runtime secrets. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
