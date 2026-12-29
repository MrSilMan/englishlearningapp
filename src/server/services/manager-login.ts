import { APIError } from "better-auth/api";
import { getAuth } from "@/server/auth/auth";
import { getDb } from "@/server/db/client";
import { logger } from "@/server/logging/logger";
import { consumeRateLimit, type RateLimitRule } from "@/server/rate-limit/rate-limit";
import { recordAudit } from "./audit";

const WINDOW_SECONDS = 15 * 60;
const PER_IP: RateLimitRule = { name: "login-ip", limit: 20, windowSeconds: WINDOW_SECONDS };
const PER_ACCOUNT: RateLimitRule = { name: "login-account", limit: 10, windowSeconds: WINDOW_SECONDS };

export type LoginResult =
  | { ok: true }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "rateLimited"; retryAfterSeconds: number };

export async function loginManager(input: {
  email: string;
  password: string;
  ip: string | null;
  headers: Headers;
}): Promise<LoginResult> {
  const email = input.email.trim().toLowerCase();

  const checks = [consumeRateLimit(PER_ACCOUNT, `${email}|${input.ip ?? "unknown"}`)];
  if (input.ip) checks.push(consumeRateLimit(PER_IP, input.ip));
  const blocked = (await Promise.all(checks)).filter((check) => !check.allowed);
  if (blocked.length > 0) {
    logger.warn("Manager login rate limited");
    return {
      ok: false,
      reason: "rateLimited",
      retryAfterSeconds: Math.max(...blocked.map((check) => check.retryAfterSeconds)),
    };
  }

  try {
    const { user } = await getAuth().api.signInEmail({
      body: { email, password: input.password },
      headers: input.headers,
    });
    await recordAudit(getDb(), { actorId: user.id, action: "manager.login", entity: "User", entityId: user.id });
    logger.info("Manager logged in", { userId: user.id });
    return { ok: true };
  } catch (error) {
    if (error instanceof APIError && error.statusCode < 500) {
      logger.warn("Manager login failed", { code: error.body?.code });
      return { ok: false, reason: "invalid" };
    }
    throw error;
  }
}

