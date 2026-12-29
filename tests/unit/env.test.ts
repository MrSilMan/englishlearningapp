import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";

const valid = {
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://user:hunter2@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_SECRET: "x".repeat(32),
};

describe("parseEnv", () => {
  it("accepts valid variables and treats empty optional ones as not set", () => {
    const env = parseEnv({ ...valid, SENTRY_DSN: "", LOG_LEVEL: "" });
    expect(env.NODE_ENV).toBe("development");
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.LOG_LEVEL).toBeUndefined();
  });

  it("names every missing variable", () => {
    expect(() => parseEnv({})).toThrow(/APP_URL[\s\S]*DATABASE_URL[\s\S]*REDIS_URL/);
  });

  it("needs both Stripe values or neither", () => {
    const stripe = { STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_WEBHOOK_SECRET: "whsec_abc" };
    expect(parseEnv({ ...valid, ...stripe }).CARD_PAYMENTS_ENABLED).toBe(true);
    expect(parseEnv({ ...valid, ...stripe, CARD_PAYMENTS_ENABLED: "false" }).CARD_PAYMENTS_ENABLED).toBe(false);
    expect(parseEnv({ ...valid, STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "" }).STRIPE_SECRET_KEY).toBeUndefined();
    expect(() => parseEnv({ ...valid, STRIPE_SECRET_KEY: "sk_test_abc" })).toThrow("STRIPE_WEBHOOK_SECRET");
    expect(() => parseEnv({ ...valid, STRIPE_WEBHOOK_SECRET: "whsec_abc" })).toThrow("STRIPE_SECRET_KEY");
    expect(() => parseEnv({ ...valid, ...stripe, STRIPE_SECRET_KEY: "pk_test_abc" })).toThrow("STRIPE_SECRET_KEY");
  });

  it("checks the renewal days and the email settings", () => {
    expect(parseEnv(valid)).toMatchObject({ RENEWAL_GRACE_DAYS: 3, OVERDUE_EXPIRY_DAYS: 30 });
    expect(parseEnv({ ...valid, RENEWAL_GRACE_DAYS: "0", OVERDUE_EXPIRY_DAYS: "" })).toMatchObject({ RENEWAL_GRACE_DAYS: 0, OVERDUE_EXPIRY_DAYS: 30 });
    expect(() => parseEnv({ ...valid, RENEWAL_GRACE_DAYS: "30" })).toThrow("OVERDUE_EXPIRY_DAYS");
    expect(() => parseEnv({ ...valid, RENEWAL_GRACE_DAYS: "-1" })).toThrow("RENEWAL_GRACE_DAYS");
    const SMTP_URL = "smtp://user:hunter2@mail.example.com:587";
    expect(parseEnv({ ...valid, SMTP_URL, EMAIL_FROM: "NewFluent <ola@example.com>" }).SMTP_URL).toBe(SMTP_URL);
    expect(() => parseEnv({ ...valid, SMTP_URL })).toThrow("EMAIL_FROM");
    expect(() => parseEnv({ ...valid, SMTP_URL: "https://mail.example.com", EMAIL_FROM: "a@b.c" })).toThrow("SMTP_URL");
  });

  it("never lets a real key or another server near the fake Stripe", () => {
    const test = { ...valid, STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_WEBHOOK_SECRET: "whsec_abc" };
    const local = "http://127.0.0.1:12111";
    expect(parseEnv({ ...test, STRIPE_API_URL: local }).STRIPE_API_URL).toBe(local);
    for (const STRIPE_API_URL of ["http://example.com", "http://localhost.example.com", "https://127.0.0.1", "http://10.0.0.1"]) {
      expect(() => parseEnv({ ...test, STRIPE_API_URL }), STRIPE_API_URL).toThrow("STRIPE_API_URL");
    }
    for (const STRIPE_SECRET_KEY of ["sk_live_abc", "rk_live_abc"]) {
      expect(() => parseEnv({ ...test, STRIPE_SECRET_KEY, STRIPE_API_URL: local })).toThrow("STRIPE_API_URL");
    }
  });

  it("keeps Pix off by default, and Pix Automático off without Pix", () => {
    expect(parseEnv(valid)).toMatchObject({ PIX_ENABLED: false, PIX_AUTOMATIC_ENABLED: false, PIX_IOF_PAID_BY: "student" });
    expect(parseEnv({ ...valid, PIX_ENABLED: "true", PIX_AUTOMATIC_ENABLED: "true" }).PIX_AUTOMATIC_ENABLED).toBe(true);
    expect(() => parseEnv({ ...valid, PIX_AUTOMATIC_ENABLED: "true" })).toThrow("PIX_AUTOMATIC_ENABLED");
  });

  it("refuses to start with the Multicaixa mock in production or next to real money", () => {
    const mock = { ...valid, MULTICAIXA_PROVIDER: "mock" };
    expect(parseEnv(mock).MULTICAIXA_PROVIDER).toBe("mock");
    expect(parseEnv({ ...valid, MULTICAIXA_PROVIDER: "" }).MULTICAIXA_PROVIDER).toBeUndefined();
    const live = { STRIPE_SECRET_KEY: "sk_live_abc", STRIPE_WEBHOOK_SECRET: "whsec_abc" };
    for (const changes of [{ NODE_ENV: "production" }, live]) {
      expect(() => parseEnv({ ...mock, ...changes })).toThrow("MULTICAIXA_PROVIDER");
    }
  });

  it("rejects the wrong protocol without printing the value", () => {
    let message = "";
    try {
      parseEnv({ ...valid, DATABASE_URL: "mysql://user:hunter2@localhost/db" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain("hunter2");
  });
});
