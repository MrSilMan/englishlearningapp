import { describe, expect, it } from "vitest";
import { redact, redactText } from "@/lib/redact";
import { sharedSentryOptions } from "@/lib/sentry-options";

describe("redact", () => {
  it.each([
    ["email", "sent to ana.silva@example.com today", "ana.silva"],
    ["phone", "call +244 923 456 789 now", "923"],
    ["compact phone", "call +5511987654321 now", "98765"],
    ["join link", "GET https://app.test/join/abc123SECRET?x=1", "abc123SECRET"],
    ["renewal link", "GET /renovar/abc123SECRET/pagamento", "abc123SECRET"],
    ["sign-in link", "POST /conta/acesso/abc123SECRET 200", "abc123SECRET"],
    ["mail server password", "smtp://user:hunter2@mail.example.com:587", "hunter2"],
    ["query token", "/conta?token=abc123SECRET", "abc123SECRET"],
    ["bearer token", "Authorization: Bearer abc123SECRET", "abc123SECRET"],
    ["Stripe key", "key sk_test_abc123SECRET failed", "abc123SECRET"],
    ["connection string", "postgresql://user:hunter2@db:5432/x", "hunter2"],
  ])("removes a %s from text", (_name, text, secret) => {
    expect(redactText(text)).not.toContain(secret);
  });

  it("removes sensitive keys at any depth and keeps the rest", () => {
    expect(redact({ student: { phone: "923456789", country: "AO" }, items: [{ accessToken: "x" }] })).toEqual({
      student: { phone: "[REDACTED]", country: "AO" },
      items: [{ accessToken: "[REDACTED]" }],
    });
  });

  it("cleans errors and their causes", () => {
    const error = new Error("failed for ana@example.com", { cause: new Error("token=1 +351912345678") });
    const text = JSON.stringify(redact(error));
    expect(text).toContain("failed for");
    expect(text).not.toContain("ana@example.com");
    expect(text).not.toContain("912345678");
  });

  it("keeps ordinary IDs, amounts and dates", () => {
    const value = { paymentId: "pi_3Nabc", amount: 1500000, date: "2026-12-28T10:00:00.000Z" };
    expect(redact(value)).toEqual(value);
  });

  it("handles circular data without changing the original", () => {
    const value: Record<string, unknown> = { email: "ana@example.com" };
    value.self = value;
    expect(redact(value)).toEqual({ email: "[REDACTED]", self: "[Circular]" });
    expect(value.email).toBe("ana@example.com");
  });

  it("is applied to Sentry events", () => {
    const event = { request: { url: "https://app.test/join/SECRET" }, user: { email: "ana@example.com" } };
    const text = JSON.stringify(sharedSentryOptions.beforeSend(event));
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("ana@example.com");
  });
});
